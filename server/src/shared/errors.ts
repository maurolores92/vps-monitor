/** Campos que consultamos de un error capturado. Ninguno está garantizado. */
export interface ErrorDetails {
  name?: string;
  message?: string;
  code?: string;
  statusCode?: number;
  cause?: unknown;
}

/** Permite leer un error `unknown` sin asumir que es una instancia de Error. */
export const errorDetails = (err: unknown): ErrorDetails =>
  typeof err === 'object' && err !== null ? (err as ErrorDetails) : {};

export const errorMessage = (err: unknown, fallback = String(err)): string =>
  errorDetails(err).message || fallback;
