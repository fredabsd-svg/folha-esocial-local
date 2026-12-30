import { useEffect, useState } from 'react';
import './Portal.css';
import { Tabs } from '../componentes';
import { IconeChave, IconeNuvemDownload, IconeRadar } from '../icones';
import { AbaConexaoDiretaA1 } from './obter/AbaA1';
import { AbaMonitorEnvios } from './obter/AbaMonitor';
import { AbaPortal } from './obter/AbaPortal';

type AbaObter = 'a1' | 'monitor' | 'portal';

const normalizarAba = (raw?: string): AbaObter => (raw === 'a1' || raw === 'monitor' ? raw : 'portal');

export function ObterXmls({ abaInicial }: { abaInicial?: string }) {
  const [aba, setAba] = useState<AbaObter>(() => normalizarAba(abaInicial));

  useEffect(() => {
    if (abaInicial) setAba(normalizarAba(abaInicial));
  }, [abaInicial]);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Obter XMLs</h1>
          <p>Busque no eSocial os eventos da empresa escolhida no topo e traga para as conferências.</p>
        </div>
      </div>

      <Tabs<AbaObter>
        ativa={aba}
        aoMudar={setAba}
        abas={[
          { id: 'portal', rotulo: 'Gov.br e downloads', icone: <IconeNuvemDownload size={15} /> },
          { id: 'a1', rotulo: 'Certificado A1', icone: <IconeChave size={15} /> },
          { id: 'monitor', rotulo: 'O que já foi enviado', icone: <IconeRadar size={15} /> },
        ]}
      />

      {aba === 'a1' && <AbaConexaoDiretaA1 />}
      {aba === 'monitor' && <AbaMonitorEnvios />}
      {aba === 'portal' && <AbaPortal />}
    </>
  );
}
