import type { GroupId, ScenarioDef } from '../engine/types';
import { L } from '../engine/types';
import { balanceamento, limite } from './porta';
import { ESCALA_SCENARIOS } from './escala';
import { SEGURANCA_SCENARIOS } from './seguranca';
import { COMANDAS_SCENARIOS } from './comandas';
import { FALHAS_SCENARIOS } from './falhas';
import { ESTUFA_SCENARIOS } from './estufa';
import { GERENCIA_SCENARIOS } from './gerencia';
import { PEDIDOS_SCENARIOS } from './pedidos';
import { ACORDO_SCENARIOS } from './acordo';
import { COORDENACAO_SCENARIOS } from './coordenacao';
import { ESTOQUE_SCENARIOS } from './estoque';
import { ENDERECOS_SCENARIOS } from './enderecos';
import { TURNO_SCENARIOS } from './turno';
import { PAINEL_SCENARIOS } from './painel';
import { ARQUIVO_SCENARIOS } from './arquivo';
import { FLUXO_SCENARIOS } from './fluxo';

export const GROUPS: { id: GroupId; icon: string; title: L }[] = [
  { id: 'escala', icon: '🏗️', title: L('Crescer a cozinha', 'Growing the kitchen') },
  { id: 'porta', icon: '🚪', title: L('Porta e balcão', 'Door and counter') },
  { id: 'estufa', icon: '🔥', title: L('Estufa e filiais próximas', 'Warmer and nearby outlets') },
  { id: 'cozinha', icon: '🍳', title: L('Fluxo das comandas', 'Order flow') },
  { id: 'pedidos', icon: '🧾', title: L('Pedidos que não podem se perder', 'Orders that must not get lost') },
  { id: 'equipe', icon: '👩‍🍳', title: L('Equipe em acordo', 'Staff in agreement') },
  { id: 'estoque', icon: '🧊', title: L('Estoque e arquivo', 'Stock and records') },
  { id: 'gerencia', icon: '📋', title: L('Gerência e consultoria', 'Management and advice') },
];

export const SCENARIOS: ScenarioDef[] = [
  ...ESCALA_SCENARIOS,
  ...TURNO_SCENARIOS,
  balanceamento,
  limite,
  ...SEGURANCA_SCENARIOS,
  ...ENDERECOS_SCENARIOS,
  ...ESTUFA_SCENARIOS,
  ...COMANDAS_SCENARIOS,
  ...FALHAS_SCENARIOS,
  ...FLUXO_SCENARIOS,
  ...PEDIDOS_SCENARIOS,
  ...ACORDO_SCENARIOS,
  ...COORDENACAO_SCENARIOS,
  ...ESTOQUE_SCENARIOS,
  ...ARQUIVO_SCENARIOS,
  ...GERENCIA_SCENARIOS,
  ...PAINEL_SCENARIOS,
];

const byId = new Map(SCENARIOS.map((s) => [s.id, s]));

export function getScenario(id: string | null | undefined): ScenarioDef | undefined {
  return id ? byId.get(id) : undefined;
}

/** Scenario that demonstrates a given simulator key. */
export function scenarioForSimulator(key: string): ScenarioDef | undefined {
  return SCENARIOS.find((s) => s.simulators.includes(key));
}
