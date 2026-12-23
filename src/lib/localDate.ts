/** Fecha de hoy en la hora de la tienda (yyyy-mm-dd). Con toISOString(), de madrugada salía el día anterior. */
export function localDate(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
