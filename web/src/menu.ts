import type { ComponentType } from 'react';
import {
  IconeAjustes,
  IconeAlerta,
  IconeCodigo,
  IconeEdicao,
  IconeEmpresa,
  IconeNuvemDownload,
  IconePainel,
  IconeRadar,
  IconeRelatorio,
  IconeSparkles,
  IconeUpload,
  IconeUsuarios,
  type IconeProps,
} from './icones';

export interface ItemMenu {
  grupo?: string;
  id: string;
  rotulo: string;
  icone: ComponentType<IconeProps>;
}

/** Na ordem do trabalho do mês: obter os dados, conferir a folha e entregar. */
export const MENU: ItemMenu[] = [
  { grupo: 'Início', id: 'painel', rotulo: 'Visão geral', icone: IconePainel },
  { id: 'copiloto', rotulo: 'Copiloto IA', icone: IconeSparkles },
  { grupo: 'Obter dados', id: 'obter', rotulo: 'Obter XMLs', icone: IconeNuvemDownload },
  { id: 'importacoes', rotulo: 'Importações', icone: IconeUpload },
  { id: 'eventos', rotulo: 'Eventos', icone: IconeCodigo },
  { grupo: 'Conferir a folha', id: 'trabalhadores', rotulo: 'Trabalhadores', icone: IconeUsuarios },
  { id: 'pendencias', rotulo: 'Pendências', icone: IconeAlerta },
  { id: 'complementos', rotulo: 'Complementos', icone: IconeEdicao },
  { grupo: 'Entregar', id: 'relatorios', rotulo: 'Relatórios', icone: IconeRelatorio },
  { id: 'automacao', rotulo: 'Guias e automação', icone: IconeRadar },
  { grupo: 'Escritório', id: 'empresas', rotulo: 'Empresas', icone: IconeEmpresa },
  { id: 'configuracoes', rotulo: 'Configurações', icone: IconeAjustes },
];
