import {
  LayoutDashboard,
  Search,
  MessageSquareText,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Rótulo curto da etapa em que a seção fica disponível; `undefined` = já disponível. */
  comingSoon?: string;
};

/**
 * Itens ainda não implementados aparecem desabilitados com a fase prevista —
 * nunca como links para páginas vazias ou botões que não funcionam.
 */
export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Painel", icon: LayoutDashboard },
  { href: "/prospeccoes", label: "Prospecções", icon: Search },
  { href: "/influenciadores", label: "Influenciadores", icon: Users },
  { href: "/mensagens", label: "Mensagens", icon: MessageSquareText, comingSoon: "Em breve" },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];
