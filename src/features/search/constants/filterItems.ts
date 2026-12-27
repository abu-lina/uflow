import { CircleParking, HandHeart, HeartHandshake, Moon } from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { PrayerRug } from '@/components/icons/PrayerRug';
import type { Section } from '@/config/sectionFilters';

export interface FilterItem {
  key: string;
  titleKey: string;
  subtitleKey: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

/** The Values & Amenities items: one list for the filter panel and the map card chips. */
export const FILTER_ITEMS: FilterItem[] = [
  {
    key: 'muslim',
    titleKey: 'suchen.filter.items.muslim.title',
    subtitleKey: 'suchen.filter.items.muslim.subtitle',
    Icon: Moon,
  },
  {
    key: 'spenden',
    titleKey: 'suchen.filter.items.spenden.title',
    subtitleKey: 'suchen.filter.items.spenden.subtitle',
    Icon: HandHeart,
  },
  {
    key: 'solidaritaet',
    titleKey: 'suchen.filter.items.solidaritaet.title',
    subtitleKey: 'suchen.filter.items.solidaritaet.subtitle',
    Icon: HeartHandshake,
  },
  {
    key: 'parken',
    titleKey: 'suchen.filter.items.parken.title',
    subtitleKey: 'suchen.filter.items.parken.subtitle',
    Icon: CircleParking,
  },
  {
    key: 'gebet',
    titleKey: 'suchen.filter.items.gebet.title',
    subtitleKey: 'suchen.filter.items.gebet.subtitle',
    Icon: PrayerRug,
  },
];

/** Ummah has no values or amenities; Stores have no "Muslim owned". The one place this rule lives. */
export function filterItemsForSection(section: Section | undefined): FilterItem[] {
  if (section === 'ummah') return [];
  if (section === 'store') return FILTER_ITEMS.filter((item) => item.key !== 'muslim');
  return FILTER_ITEMS;
}
