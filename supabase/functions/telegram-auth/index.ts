import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyTelegramInitData(initData: string, botToken: string) {
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) throw new Error("Missing Telegram signature");

  params.delete("hash");
  params.delete("signature");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const encoder = new TextEncoder();
  const secretKey = await crypto.subtle.importKey(
    "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const secret = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken));
  const hmacKey = await crypto.subtle.importKey(
    "raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(dataCheckString)));
  const calculatedHash = [...signature].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!constantTimeEqual(calculatedHash, receivedHash)) throw new Error("Invalid Telegram signature");

  const authDate = Number(params.get("auth_date"));
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > 86400) {
    throw new Error("Telegram authorization data expired");
  }
  const userRaw = params.get("user");
  if (!userRaw) throw new Error("Telegram user data missing");
  const user = JSON.parse(userRaw);
  if (!user.id) throw new Error("Telegram user ID missing");
  return user as { id: number; username?: string; first_name?: string };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  try {
    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!botToken || !supabaseUrl || !serviceRoleKey || !anonKey) {
      return response({ error: "Server secrets are not configured" }, 500);
    }

    const body = await req.json();
    if (typeof body.initData !== "string" || !body.initData) {
      return response({ error: "Telegram initData is required" }, 400);
    }
    const telegramUser = await verifyTelegramInitData(body.initData, botToken);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

    const authHeader = req.headers.get("Authorization");
    const accessToken = authHeader?.replace(/^Bearer\s+/i, "");
    if (accessToken && accessToken !== anonKey) {
      const caller = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
      const { data: callerData, error: callerError } = await caller.auth.getUser(accessToken);
      if (callerError || !callerData.user) return response({ error: "Invalid Aincore session" }, 401);

      const { data: existing } = await admin.from("telegram_accounts")
        .select("user_id").eq("telegram_id", String(telegramUser.id)).maybeSingle();
      if (existing && existing.user_id !== callerData.user.id) {
        return response({ error: "This Telegram account is already linked to another Aincore account" }, 409);
      }
      const { error: linkError } = await admin.from("telegram_accounts").upsert({
        telegram_id: String(telegramUser.id),
        user_id: callerData.user.id,
        telegram_username: telegramUser.username ?? null,
      }, { onConflict: "telegram_id" });
      if (linkError) throw linkError;
      return response({ linked: true });
    }

    const { data: mapping, error: mappingError } = await admin.from("telegram_accounts")
      .select("user_id").eq("telegram_id", String(telegramUser.id)).maybeSingle();
    if (mappingError) throw mappingError;

    let email: string;
    if (mapping?.user_id) {
      const { data: userData, error: userError } = await admin.auth.admin.getUserById(mapping.user_id);
      if (userError || !userData.user?.email) throw new Error("Linked Aincore account not found");
      email = userData.user.email;
    } else {
      email = `telegram_${telegramUser.id}@telegram.aincore.invalid`;
      const randomPassword = `${crypto.randomUUID()}A1!${crypto.randomUUID()}`;
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password: randomPassword, email_confirm: true,
        user_metadata: { telegram_id: String(telegramUser.id), telegram_username: telegramUser.username ?? null },
      });
      if (createError) {
        if (!createError.message.toLowerCase().includes("already")) throw createError;
        const { data: found, error: lookupError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (lookupError) throw lookupError;
        const foundUser = found.users.find((u) => u.email === email);
        if (!foundUser) throw createError;
        const { error: linkError } = await admin.from("telegram_accounts").upsert({
          telegram_id: String(telegramUser.id), user_id: foundUser.id,
          telegram_username: telegramUser.username ?? null,
        }, { onConflict: "telegram_id" });
        if (linkError) throw linkError;
      } else {
        const { error: linkError } = await admin.from("telegram_accounts").insert({
          telegram_id: String(telegramUser.id), user_id: created.user.id,
          telegram_username: telegramUser.username ?? null,
        });
        if (linkError) throw linkError;
      }
    }

    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink", email,
    });
    if (linkError || !link.properties?.hashed_token) throw linkError ?? new Error("Could not create login link");
    return response({ linked: false, token_hash: link.properties.hashed_token, type: "magiclink" });
  } catch (error) {
    console.error("telegram-auth:", error);
    return response({ error: error instanceof Error ? error.message : "Telegram authentication failed" }, 400);
  }
});
