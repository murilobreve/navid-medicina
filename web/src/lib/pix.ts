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

export function pixCode({ chave, nome, cidade, valor, txid = "***" }: { chave: string; nome: string; cidade: string; valor: number; txid?: string }) {
  const conta = f("00", "br.gov.bcb.pix") + f("01", chave.trim());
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
