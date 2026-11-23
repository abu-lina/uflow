'use client';

import { use, useEffect, useState } from 'react';
import { Icon } from '@iconify/react';

import { supabase } from '@/lib/supabase/client';
import type { Offer } from '@/types/offer';
import { FooterAction } from '@/components/ui/FooterAction';
import { useLanguage } from '@/providers/LanguageProvider';
import { useBackOrParent } from '@/hooks/useBackOrFallback';
import { useRedirectFoodProvider } from '@/features/providers/hooks/useRedirectFoodProvider';

export default function EditOffersPage({ params }: { params: Promise<{ provider_id: string }> }) {
  const resolvedParams = use(params);
  useRedirectFoodProvider(resolvedParams.provider_id);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [selectedOfferIds, setSelectedOfferIds] = useState<string[]>([]);
  const [providerCategoryId, setProviderCategoryId] = useState<string | null>(null);
  const [newOffer, setNewOffer] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const goBack = useBackOrParent();
  const { t, language } = useLanguage();

  // Load offers from database
  useEffect(() => {
    async function fetchOffers() {
      setIsLoading(true);
      try {
        const { data, error } = await supabase
          .from('offers')
          .select('*')
          .order('name_de', { ascending: true });

        if (error) {
          console.error('Error fetching offers:', error);
        } else if (data) {
          setOffers(data);
        }
      } catch (error) {
        console.error('Error fetching offers:', error);
      } finally {
        setIsLoading(false);
      }
    }

    void fetchOffers();
  }, []);

  // Load current selections
  useEffect(() => {
    const loadCurrentOffers = async () => {
      try {
        // First check localStorage for any pending selection
        const stored = localStorage.getItem(`edit_offers_${resolvedParams.provider_id}`);
        if (stored) {
          setSelectedOfferIds(JSON.parse(stored));
          return;
        }

        // If no localStorage value, fetch current provider offers
        const { data, error } = await supabase
          .from('providers')
          .select('offers_ids, category_id')
          .eq('provider_id', resolvedParams.provider_id)
          .single();

        if (!error && data) {
          if (data.offers_ids) {
            setSelectedOfferIds(data.offers_ids);
          }
          if (data.category_id) {
            setProviderCategoryId(data.category_id);
          }
        }
      } catch (error) {
        console.error('Error loading current offers:', error);
      }
    };

    void loadCurrentOffers();
  }, [resolvedParams.provider_id]);

  const filteredOffers = offers.filter((offer) => {
    const offerName =
      language === 'en'
        ? offer.name_en || offer.name_de || ''
        : offer.name_de || offer.name_en || '';
    return offerName.toLowerCase().includes(searchQuery.toLowerCase());
  });

  const toggleOffer = (offerId: string) => {
    setSelectedOfferIds((prev) => {
      const newSelection = prev.includes(offerId)
        ? prev.filter((id) => id !== offerId)
        : [...prev, offerId];

      localStorage.setItem(
        `edit_offers_${resolvedParams.provider_id}`,
        JSON.stringify(newSelection),
      );
      return newSelection;
    });
  };

  const createOffer = async () => {
    if (!newOffer.trim()) return;

    setIsCreating(true);
    try {
      // Migration 006 made category_id NOT NULL; use provider's category or default to 'Sonstiges' (Other)
      const DEFAULT_CATEGORY_ID = '5e5d910d-d790-4184-a061-9cd74d0950e8';
      const effectiveCategoryId = providerCategoryId || DEFAULT_CATEGORY_ID;
      const { data, error } = await supabase
        .from('offers')
        .insert([{ name_de: newOffer.trim(), category_id: effectiveCategoryId }])
        .select()
        .single();

      if (error) {
        console.error('Error creating offer:', error);
      } else if (data) {
        setOffers((prev) => [...prev, data]);
        const newSelection = [...selectedOfferIds, data.offer_id];
        setSelectedOfferIds(newSelection);
        localStorage.setItem(
          `edit_offers_${resolvedParams.provider_id}`,
          JSON.stringify(newSelection),
        );
        setNewOffer('');
      }
    } catch (error) {
      console.error('Error creating offer:', error);
    } finally {
      setIsCreating(false);
    }
  };

  const handleSave = () => {
    goBack();
  };

  return (
    <div className="h-screen-fix flex flex-col bg-gradient-to-b from-[#F5F5F5] to-[#FBFBFB]">
      {/* Header */}
      <header className="fixed left-0 right-0 top-0 z-50 bg-white/10 pt-[calc(env(safe-area-inset-top)+24px)] backdrop-blur-3xl">
        <div className="mx-auto flex h-10 w-full max-w-[393px] items-start pl-7 pr-4">
          <button
            aria-label={t('editProvider.back')}
            className="-ml-1 flex h-8 w-8 items-center justify-center"
            onClick={goBack}
          >
            <Icon className="h-8 w-8 text-[#272727]" icon="material-symbols:chevron-left" />
          </button>
          <h1 className="text-xl font-semibold text-content-heading">
            {t('editProvider.editOffers.title')}
          </h1>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[393px] px-4 pb-24 pt-[calc(env(safe-area-inset-top)+24px+40px+24px)]">
          {/* Search Bar */}
          <div className="mb-4">
            <div className="relative">
              <Icon
                className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400"
                icon="lucide:search"
              />
              <input
                className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-10 pr-4 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder={t('editProvider.editOffers.searchPlaceholder')}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {/* Subtitle */}
          <div className="mb-4">
            <p className="text-sm font-normal leading-[17px] text-[#7A7A7A]">
              {t('editProvider.editOffers.description')}
            </p>
          </div>

          {/* Create New Offer */}
          <div className="mb-6">
            <h3 className="mb-2 text-sm font-medium text-[#232323]">
              {t('editProvider.editOffers.createNew')}
            </h3>
            <div className="flex gap-2">
              <input
                className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                placeholder={t('editProvider.editOffers.offerPlaceholder')}
                type="text"
                value={newOffer}
                onChange={(e) => setNewOffer(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && createOffer()}
              />
              <button
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark active:bg-primary-darker disabled:opacity-50"
                disabled={!newOffer.trim() || isCreating}
                onClick={createOffer}
              >
                {isCreating ? '...' : t('editProvider.editOffers.add')}
              </button>
            </div>
          </div>

          {/* Offers List */}
          <div className="mb-4">
            <h3 className="mb-4 text-sm font-medium text-[#232323]">
              {t('editProvider.editOffers.availableOffers')}
            </h3>
          </div>
          <div className="space-y-2">
            {isLoading ? (
              <div className="flex h-32 items-center justify-center">
                <span className="text-gray-500">{t('editProvider.editOffers.loading')}</span>
              </div>
            ) : (
              filteredOffers.map((offer) => (
                <button
                  key={offer.offer_id}
                  className={`w-full rounded-xl px-4 py-3 text-left transition-all duration-200 ${
                    selectedOfferIds.includes(offer.offer_id)
                      ? 'border border-primary bg-primary-light text-content-heading'
                      : 'border border-gray-200 bg-white text-[#232323] hover:border-gray-300 hover:bg-gray-50'
                  }`}
                  onClick={() => toggleOffer(offer.offer_id)}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">
                      {language === 'en'
                        ? offer.name_en || offer.name_de || ''
                        : offer.name_de || offer.name_en || ''}
                    </span>
                    {selectedOfferIds.includes(offer.offer_id) && (
                      <Icon className="h-5 w-5 text-primary" icon="lucide:check" />
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </main>

      {/* Save Button */}
      <FooterAction
        actionButton={{
          label:
            selectedOfferIds.length > 0
              ? t('editProvider.editOffers.selected').replace(
                  '{{count}}',
                  selectedOfferIds.length.toString(),
                )
              : t('editProvider.editOffers.selectOffers'),
          icon: 'lucide:check',
          onClick: handleSave,
          variant: 'primary',
          disabled: selectedOfferIds.length === 0,
          'aria-label': t('editProvider.editOffers.saveAria'),
        }}
      />
    </div>
  );
}
