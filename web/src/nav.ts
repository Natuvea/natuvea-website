export type NavKey = 'contact' | 'privacy';

export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
}

const items: Record<NavKey, NavItem> = {
  contact: { key: 'contact', label: 'Contact', href: '/contact.html' },
  privacy: { key: 'privacy', label: 'Privacy', href: '/privacy.html' },
};

export const primaryNav: NavItem[] = [items.contact];
export const footerNav: NavItem[] = [items.privacy, items.contact];
