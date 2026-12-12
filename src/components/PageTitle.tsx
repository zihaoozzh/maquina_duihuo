/** Título grande y claro de cada pantalla (debajo de la cabecera azul). */
export default function PageTitle({ children }: { children: string }) {
  // El título visible está en la cabecera; este se mantiene para lectores de pantalla.
  return <h1 className="sr-only">{children}</h1>;
}
