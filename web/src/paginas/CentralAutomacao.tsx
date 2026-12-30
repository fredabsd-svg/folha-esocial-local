import { useCallback, useEffect, useState } from 'react';
import { Tabs } from '../componentes';
import { useApp } from '../contexto';
import { AvisosPrazos } from './automacao/AvisosPrazos';
import { contarAvisos, normalizarAba, type AbaAutomacao } from './automacao/comum';
import { Conexoes } from './automacao/Conexoes';
import { EmpresaNova } from './automacao/EmpresaNova';
import { GuiasDoMes } from './automacao/GuiasDoMes';
import './Automacao.css';

export function CentralAutomacao({ abaInicial }: { abaInicial?: string }) {
  const [aba, setAba] = useState<AbaAutomacao>(() => normalizarAba(abaInicial));
  const [avisos, setAvisos] = useState(0);
  const { versaoDados } = useApp();

  useEffect(() => {
    setAba(normalizarAba(abaInicial));
  }, [abaInicial]);

  const mudarAba = useCallback((a: AbaAutomacao) => {
    setAba(a);
    window.history.replaceState(null, '', `#/automacao/${a}`);
  }, []);

  useEffect(() => {
    const atualizar = () => void contarAvisos().then(setAvisos).catch(() => undefined);
    atualizar();
    const ouvir = (ev: Event) => {
      if ((ev as CustomEvent<{ tipo?: string }>).detail?.tipo === 'radar_atualizado') atualizar();
    };
    window.addEventListener('folha:sse', ouvir);
    return () => window.removeEventListener('folha:sse', ouvir);
  }, [versaoDados]);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Automação</h1>
          <p>Guias do mês, prazos que pedem ação, entrada de empresas novas e conexões com serviços oficiais.</p>
        </div>
      </div>

      <Tabs<AbaAutomacao>
        ativa={aba}
        aoMudar={mudarAba}
        abas={[
          { id: 'guias', rotulo: 'Guias do mês' },
          { id: 'radar', rotulo: 'Avisos e prazos', contagem: avisos },
          { id: 'empresa-nova', rotulo: 'Receber empresa nova' },
          { id: 'conectores', rotulo: 'Conexões oficiais' },
        ]}
      />

      {aba === 'guias' && <GuiasDoMes />}
      {aba === 'radar' && <AvisosPrazos aoContar={setAvisos} />}
      {aba === 'empresa-nova' && <EmpresaNova aoIrGuias={() => mudarAba('guias')} />}
      {aba === 'conectores' && <Conexoes />}
    </>
  );
}
