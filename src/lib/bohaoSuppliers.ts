/** Proveedores de Bohao: tipo y búsqueda por parecido de nombre (sin tocar la red). */
/** Proveedor de Bohao tal como lo sube el agente (solo lectura). */
export interface BohaoSupplier {
  id: number;
  name: string;
  nameCn: string;
  cif: string;
}

const norm = (v: string) =>
  ` ${v
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")} `
    .replace(/ (s l u|s l|s a|slu|sl|sa) /g, " ")
    .replace(/ (s l u|s l|s a|slu|sl|sa) /g, " ")
    .trim();

/** Proveedores de Bohao que se parecen al nombre dado (el mejor primero). Nunca elige solo: solo sugiere. */
export function suggestBohaoSuppliers(name: string, list: BohaoSupplier[], max = 3): BohaoSupplier[] {
  const n = norm(name);
  if (!n) return [];
  const scored = list
    .map((p) => {
      const a = norm(p.name);
      const b = norm(p.nameCn);
      let score = 0;
      if (a === n || b === n) score = 3;
      else if ((a && (a.includes(n) || n.includes(a))) || (b && (b.includes(n) || n.includes(b)))) score = 2;
      else if (n.split(" ").some((w) => w.length > 3 && (a.split(" ").includes(w) || b.split(" ").includes(w)))) score = 1;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score);
  return scored.slice(0, max).map((x) => x.p);
}

/** El proveedor de Bohao que se enlaza solo: solo si el nombre coincide exacto o es el único parecido. */
export function bestBohaoSupplier(name: string, list: BohaoSupplier[]): BohaoSupplier | null {
  const n = norm(name);
  if (!n) return null;
  const exact = list.filter((p) => norm(p.name) === n || norm(p.nameCn) === n);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const sug = suggestBohaoSuppliers(name, list, 5);
  return sug.length === 1 ? sug[0] : null;
}
