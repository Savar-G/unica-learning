const HEADER = "x-unica-pressed-at";

export function stampPress(headers: Headers): void {
  headers.set(HEADER, new Date().toISOString());
}

export function pressedAt(request: Request): Date {
  const stamped = new Date(request.headers.get(HEADER) ?? "");
  return Number.isNaN(stamped.getTime()) ? new Date() : stamped;
}
