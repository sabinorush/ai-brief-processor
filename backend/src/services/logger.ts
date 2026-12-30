export interface Logger {
  info(event: string, details?: Record<string, unknown>): void;
  error(event: string, details?: Record<string, unknown>): void;
}

function write(
  level: "info" | "error",
  event: string,
  details: Record<string, unknown> = {},
): void {
  const entry = JSON.stringify({ level, event, ...details });
  if (level === "error") console.error(entry);
  else console.log(entry);
}

export const logger: Logger = {
  info: (event, details) => write("info", event, details),
  error: (event, details) => write("error", event, details),
};
