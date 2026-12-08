import zlib from 'node:zlib';

/**
 * .zip mínimo (deflate, sem pastas nem ZIP64) para baixar vários XMLs de uma vez.
 * ponytail: tudo em memória e até 65.535 arquivos; trocar por streaming (archiver) se o volume crescer.
 */
const TABELA = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = TABELA[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

export function zipar(arquivos: { nome: string; dados: Buffer }[]): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let pos = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, 'utf8');
    const comp = zlib.deflateRawSync(a.dados);
    const crc = crc32(a.dados);
    // Campos comuns ao cabeçalho local e ao central: versão 2.0, bit 11 = nome em UTF-8, deflate, sem data
    const comum = Buffer.alloc(26);
    comum.writeUInt16LE(20, 0);
    comum.writeUInt16LE(0x0800, 2);
    comum.writeUInt16LE(8, 4);
    comum.writeUInt32LE(0, 6);
    comum.writeUInt32LE(crc, 10);
    comum.writeUInt32LE(comp.length, 14);
    comum.writeUInt32LE(a.dados.length, 18);
    comum.writeUInt16LE(nome.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), comum, nome, comp]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    comum.copy(central, 6, 0, 26);
    central.writeUInt32LE(pos, 42);
    centrais.push(central, nome);
    locais.push(local);
    pos += local.length;
  }
  const dir = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(arquivos.length, 8);
  fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(dir.length, 12);
  fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, fim]);
}
