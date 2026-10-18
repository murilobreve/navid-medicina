/** The admin area: Navid's own team. Opens alone (an admin login of its own) or inside a psychologist's menu. */
export default function Admin({ sozinho }: { sozinho?: boolean; sair?: () => void }) {
  return <div className="card"><h1 className="h3">Admin</h1>{sozinho ? null : null}</div>;
}
