declare namespace NodeJS {
  interface ProcessEnv {
    AGENT_HARNESS_LOG_LEVEL?: "debug" | "info" | "warn" | "error";
  }
}
