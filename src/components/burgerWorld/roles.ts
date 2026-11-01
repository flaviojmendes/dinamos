import type { L } from './engine/types';
import { L as text } from './engine/types';

const ROLES: Record<string, L> = {
  customer: text('Cliente', 'Customer'),
  ze: text('Seu Zé', 'Mr. Zé'),
  chef: text('Chef', 'Chef'),
  cook: text('Chapeiro', 'Grill cook'),
  fryer: text('Fritador', 'Fry cook'),
  cashier: text('Caixa', 'Cashier'),
  host: text('Recepcionista', 'Host'),
  manager: text('Gerente', 'Manager'),
  runner: text('Auxiliar', 'Helper'),
  moto: text('Motoboy', 'Delivery rider'),
  barman: text('Barman', 'Bartender'),
  baker: text('Padeiro', 'Baker'),
  stock: text('Estoquista', 'Stock keeper'),
  advisor: text('Consultor de lanches', 'Menu advisor'),
  guard: text('Segurança', 'Security'),
  waiter: text('Garçom', 'Waiter'),
};

export function roleLabel(role: string): L {
  return ROLES[role] ?? text(role, role);
}
