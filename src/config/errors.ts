export type ConfigErrorCode = "config_not_found" | "config_invalid_json" | "config_schema";

export class UsageError extends Error {
  readonly code = "usage_error";

  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export class ConfigError extends Error {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string) {
    super(message);
    this.name = "ConfigError";
    this.code = code;
  }
}

export class EnvironmentError extends Error {
  readonly code = "no_editors";

  constructor(message: string) {
    super(message);
    this.name = "EnvironmentError";
  }
}
