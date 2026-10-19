/** Pix "copia e cola" (BR Code, static) as the Banco Central's manual describes it: EMV fields and a CRC16 at the end. */
function f(id: string, value: string) {
  return id + String(value.length).padStart(2, "0") + value;
}

function plain(s: string, max: number) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 ]/g, "").toUpperCase().slice(0, max).trim();
}

function crc16(s: string) {
  let crc = 0xffff;
  for (const ch of new TextEncoder().encode(s)) {
    crc ^= ch << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function cpfValido(d: string) {
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** The key as the Banco Central writes it in the code: CPF and CNPJ in digits, a phone as +55 and the digits, e-mail and
 *  random key in lower case. A key typed with dots, dashes or the phone's parentheses still makes a code the bank accepts. */
export function chavePix(chave: string): string {
  const t = chave.trim();
  if (t.includes("@") || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return t.toLowerCase();
  const d = t.replace(/\D/g, "");
  if (t.startsWith("+")) return `+${d}`;
  if (d.length === 14) return d;                                                    // CNPJ
  const pareceFone = /[()\s]/.test(t) || (t.includes("-") && !t.includes("."));     // (11) 98765-4321, not 529.982.247-25
  if (d.length === 11 && cpfValido(d) && !pareceFone) return d;                     // CPF
  if (d.length === 10 || d.length === 11) return `+55${d}`;                         // a phone with its area code
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return `+${d}`;
  return t;
}

export function pixCode({ chave, nome, cidade, valor, txid = "***" }: { chave: string; nome: string; cidade: string; valor: number; txid?: string }) {
  const conta = f("00", "br.gov.bcb.pix") + f("01", chavePix(chave));
  const payload =
    f("00", "01") +
    f("26", conta) +
    f("52", "0000") +
    f("53", "986") +
    (valor > 0 ? f("54", valor.toFixed(2)) : "") +
    f("58", "BR") +
    f("59", plain(nome || "Consultorio", 25) || "CONSULTORIO") +
    f("60", plain(cidade || "Brasil", 15) || "BRASIL") +
    f("62", f("05", txid.replace(/[^A-Za-z0-9*]/g, "").slice(0, 25) || "***")) +
    "6304";
  return payload + crc16(payload);
}
