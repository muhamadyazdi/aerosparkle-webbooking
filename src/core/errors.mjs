export class AeroError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "AeroError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      ok: false,
      error: {
        code: this.code,
        message: this.message,
        details: this.details
      }
    };
  }
}

export function asAeroError(error) {
  if (error instanceof AeroError) return error;
  console.error(error);
  return new AeroError(500, "ERR-INTERNAL", "An unexpected server error occurred.");
}
