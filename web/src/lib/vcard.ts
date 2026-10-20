/** The vCard a patient saves to their phone's contacts: the consultório's name, the page, and only what it shows. */
export function vcard(d: { nome_consultorio: string; nome: string; titulo: string; crp: string; whatsapp: string; url: string; instagram: string; frase: string;
  endereco?: { logradouro: string; bairro: string; cidade: string; uf: string; cep: string } | null }): string {
  const e = (s: string) => (s || "").replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
  const l = ["BEGIN:VCARD", "VERSION:3.0", `FN:${e(d.nome_consultorio)}`, `ORG:${e(d.nome_consultorio)}`];
  if (d.nome && d.nome !== d.nome_consultorio) l.push(`N:;${e(d.nome)};;;`); else l.push(`N:;${e(d.nome_consultorio)};;;`);
  if (d.titulo || d.crp) l.push(`TITLE:${e([d.titulo, d.crp && `CRP ${d.crp}`].filter(Boolean).join(", "))}`);
  if (d.whatsapp) l.push(`TEL;TYPE=CELL:+${d.whatsapp.length > 11 ? d.whatsapp : "55" + d.whatsapp}`);
  l.push(`URL:${d.url}`);
  if (d.endereco) l.push(`ADR;TYPE=WORK:;;${e([d.endereco.logradouro, d.endereco.bairro].filter(Boolean).join(", "))};${e(d.endereco.cidade)};${e(d.endereco.uf)};${e(d.endereco.cep)};Brasil`);
  if (d.instagram) l.push(`X-SOCIALPROFILE;TYPE=instagram:https://instagram.com/${d.instagram}`);
  if (d.frase) l.push(`NOTE:${e(d.frase)}`);
  l.push("END:VCARD");
  return l.join("\r\n") + "\r\n";
}

export function baixarTexto(conteudo: string, nome: string, tipo: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo })); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 400);
}
