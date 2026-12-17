// Public settings. The Supabase "anon" key is SAFE to put here because Row Level Security protects the data.
// NEVER put your LLM key or the Supabase service_role key in this file.
window.APP_CONFIG = {
  SUPABASE_URL: "https://nixbjzvodwywncndnalp.supabase.co",        // e.g. https://abcdxyz.supabase.co
  SUPABASE_ANON_KEY: "sb_publishable_gvNvXV22na3sILW6XANwIw_gGbUU5kZ",
  MATCH_THRESHOLD: 0.45,   // lower = stricter (fewer wrong matches, more "new face" mistakes). Range 0.4 - 0.6
  USE_LLM: true            // uses /api/chat when signed in; falls back to simple built-in replies if it fails
};
