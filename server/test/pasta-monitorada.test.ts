import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { abrirArmazenamento } from './apoio.js';
import { salvarConfigPasta } from '../src/servicos/pasta.js';

describe('pasta monitorada', () => {
  it('recusa caminho vazio ou relativo e só importa sozinho o que chegar depois', async () => {
    const arm = await abrirArmazenamento();
    try {
      for (const caminho of ['', '   ', '.', 'relativo']) expect(() => salvarConfigPasta(arm, { caminho })).toThrow(/completo/);
      const nova = () => mkdtempSync(path.join(tmpdir(), 'pasta-'));
      salvarConfigPasta(arm, { caminho: nova() });
      salvarConfigPasta(arm, { ativo: true, autoImportar: true });
      const antiga = '2020-01-01T00:00:00.000Z';
      arm.salvarConfig('pasta_monitorada', { ...arm.obterConfig<object>('pasta_monitorada', {}), ativadoEm: antiga });
      expect(salvarConfigPasta(arm, { caminho: nova() }).ativadoEm! > antiga).toBe(true);
      salvarConfigPasta(arm, { autoImportar: false });
      arm.salvarConfig('pasta_monitorada', { ...arm.obterConfig<object>('pasta_monitorada', {}), ativadoEm: antiga });
      expect(salvarConfigPasta(arm, { autoImportar: true }).ativadoEm! > antiga).toBe(true);
    } finally {
      arm.fechar();
    }
  });
});
