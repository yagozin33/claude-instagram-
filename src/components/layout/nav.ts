import {
  BarChart3,
  Hash,
  LayoutDashboard,
  Megaphone,
  MessageSquareText,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Fase do roadmap em que a seção fica disponível; `undefined` = já disponível. */
  comingInPhase?: number;
};

/**
 * Itens ainda não implementados aparecem desabilitados com a fase prevista —
 * nunca como links para páginas vazias ou botões que não funcionam.
 */
export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Painel", icon: LayoutDashboard },
  { href: "/descoberta", label: "Descoberta", icon: Hash, comingInPhase: 4 },
  { href: "/influenciadores", label: "Influenciadores", icon: Users, comingInPhase: 3 },
  { href: "/mensagens", label: "Mensagens", icon: MessageSquareText, comingInPhase: 6 },
  { href: "/campanhas", label: "Campanhas", icon: Megaphone, comingInPhase: 7 },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3, comingInPhase: 8 },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];
