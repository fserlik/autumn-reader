import { defineConfig,loadEnv } from "vite";
import { shouldCompileStagingPlaySyncHook } from "./scripts/staging-play-test-hook-config.mjs";

export default defineConfig(({mode}) => {
  const stagingEnvDir = mode === "staging" ? process.env.AUTUMN_STAGING_ENV_DIR : undefined;
  const env=loadEnv(mode,stagingEnvDir||process.cwd(),"VITE_");
  if(mode==="staging"){
    const stagingUrl="https://pcysaqvlrsbfytgrxgrb.supabase.co";
    if(env.VITE_SUPABASE_URL!==stagingUrl)throw new Error("Staging builds require the Autumn Reader Staging Supabase endpoint.");
    if(env.VITE_SUPABASE_URL.includes("xzgyvydmoejtshfxjybi"))throw new Error("Production Supabase endpoint is forbidden in a Staging build.");
    if(!env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_"))throw new Error("Staging builds require a Supabase sb_publishable key.");
  }
  if ((mode === "production" || mode === "staging") && env.VITE_SUPABASE_ANON_KEY)
    throw new Error("Legacy Supabase anon key is not accepted by app builds.");
  if ((mode === "production" || mode === "staging") && !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_"))
    throw new Error("App builds require a Supabase sb_publishable key.");
  const stagingPlaySyncTestHook = shouldCompileStagingPlaySyncHook(
    mode,
    env.VITE_STAGING_PLAY_SYNC_TEST_HOOK,
    process.env.AUTUMN_ANDROID_PACKAGE ?? "",
  );
  if(Object.keys(env).some((key)=>/SERVICE_ROLE|SECRET_ACCESS|R2_ACCESS_KEY|PRIVATE_KEY|CLIENT_SECRET|DEEPL_AUTH_KEY|TRANSLATION_API_KEY/.test(key)))throw new Error("Las variables VITE_* no pueden contener secretos de backend.");
  const key=env.VITE_SUPABASE_PUBLISHABLE_KEY||"";
  if(key.startsWith("sb_secret_"))throw new Error("Usa una clave publishable/anon en el frontend.");
  try {if(JSON.parse(Buffer.from(key.split(".")[1]??"","base64url").toString()).role==="service_role")throw new Error("service_role is private");}
  catch(error){if(error instanceof Error&&error.message==="service_role is private")throw new Error("La clave service_role no se puede incluir en el frontend.");}
  return {
  envDir: stagingEnvDir||process.cwd(),
  define: {
    __AUTUMN_STAGING_PLAY_SYNC_TEST_HOOK__: JSON.stringify(stagingPlaySyncTestHook),
  },
  clearScreen: false,
  server: {
    port: Number(process.env.AUTUMN_TEST_PORT || 1420),
    strictPort: true,
    host: "127.0.0.1",
    watch: {
      ignored: ["**/src-tauri/target/**", "**/src-tauri/gen/android/**/build/**", "**/local-builds/**", "**/.gradle/**", "**/.kotlin/**", "**/test-results/**", "**/playwright-report/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
  },
  };
});
