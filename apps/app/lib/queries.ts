'use client';

import { z } from 'zod';
import { apiRequest } from '@versefloo/api-types';
import { urls } from '@versefloo/config';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SongQuery } from '@versefloo/api-types';
import { accountService, billingService, consoleService, isDemo, libraryService, obsService } from '@/services';

/** Query keys in one place so mutations can invalidate precisely. */
export const qk = {
  account: ['account'] as const,
  subscription: ['subscription'] as const,
  device: ['device'] as const,
  terms: ['terms'] as const,
  export: ['export'] as const,
  plans: ['plans'] as const,
  receipts: ['receipts'] as const,
  payment: (ref: string) => ['payment', ref] as const,
  songs: (q: SongQuery) => ['songs', q] as const,
  song: (id: string) => ['song', id] as const,
  contributions: ['contributions'] as const,
  set: ['set'] as const,
  versions: ['versions'] as const,
  services: ['services'] as const,
  serviceItems: (id: string) => ['service-items', id] as const,
  suggestions: ['suggestions'] as const,
  songFollow: ['song-follow'] as const,
  audienceLink: ['audience-link'] as const,
  consoleStatus: ['console-status'] as const,
  obsConnections: ['obs-connections'] as const,
  obsRelease: ['obs-release'] as const,
};

export const useAccount = () => useQuery({ queryKey: qk.account, queryFn: accountService.getAccount });
export const useSubscription = () => useQuery({ queryKey: qk.subscription, queryFn: accountService.getSubscription });
export const useDevice = () => useQuery({ queryKey: qk.device, queryFn: accountService.getDevice });
/** Refreshed often while the page is open, so a new connection appears without a reload. */
export const useObsConnections = () => useQuery({ queryKey: qk.obsConnections, queryFn: obsService.listConnections, refetchInterval: isDemo ? false : 10_000 });
export const useObsRelease = () => useQuery({ queryKey: qk.obsRelease, queryFn: obsService.getLatestRelease, staleTime: 10 * 60_000 });
export const useTerms = () => useQuery({ queryKey: qk.terms, queryFn: accountService.getTerms });
export const useExport = () => useQuery({ queryKey: qk.export, queryFn: accountService.getExport });
export const usePlans = () => useQuery({ queryKey: qk.plans, queryFn: billingService.listPlans, staleTime: 10 * 60_000 });
export const useReceipts = () => useQuery({ queryKey: qk.receipts, queryFn: billingService.listReceipts });
export const usePaymentStatus = (ref: string | null) =>
  useQuery({
    queryKey: qk.payment(ref ?? ''),
    queryFn: () => billingService.getPaymentStatus(ref ?? ''),
    enabled: !!ref,
    retry: false,
    // poll while the provider is still confirming
    refetchInterval: (q) => (q.state.data?.status === 'pending' ? 2500 : false),
  });
export const useSongs = (q: SongQuery) => useQuery({ queryKey: qk.songs(q), queryFn: () => libraryService.searchSongs(q), placeholderData: (prev) => prev });
export const useSong = (id: string) => useQuery({ queryKey: qk.song(id), queryFn: () => libraryService.getSong(id) });
export const useContributions = () => useQuery({ queryKey: qk.contributions, queryFn: libraryService.listContributions });
export const useSet = () => useQuery({ queryKey: qk.set, queryFn: libraryService.listSet });
export const useVersions = () => useQuery({ queryKey: qk.versions, queryFn: libraryService.listVersions });
/** Signed-out pages (Set up): live versions from GET /v1/public/bible-versions. */
export const usePublicVersions = () =>
  useQuery({
    queryKey: ['public-versions'],
    queryFn: async () => {
      if (isDemo) return (await libraryService.listVersions()).map((v) => ({ code: v.code, name: v.name, state: v.state }));
      const list = await apiRequest(urls.api, '/v1/public/bible-versions', z.array(z.object({ code: z.string(), name: z.string() })));
      return list.map((v) => ({ ...v, state: 'available' as const }));
    },
    staleTime: 10 * 60_000,
  });
export const useServices = () => useQuery({ queryKey: qk.services, queryFn: libraryService.listServices });
export const useServiceItems = (id: string | null) =>
  useQuery({ queryKey: qk.serviceItems(id ?? ''), queryFn: () => libraryService.getServiceItems(id ?? ''), enabled: !!id });
export const useSuggestions = () => useQuery({ queryKey: qk.suggestions, queryFn: consoleService.getSuggestions });
export const useSongFollow = () => useQuery({ queryKey: qk.songFollow, queryFn: consoleService.getSongFollow });
export const useConsoleStatus = () => useQuery({ queryKey: qk.consoleStatus, queryFn: consoleService.getStatus, refetchInterval: 30_000 });
export const useAudienceLink = () => useQuery({ queryKey: qk.audienceLink, queryFn: consoleService.getAudienceLink });

/** Toggle a song in/out of the church's set, keeping lists in sync. */
export function useToggleSet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, inSet }: { id: string; inSet: boolean }) => (inSet ? libraryService.addToSet(id) : libraryService.removeFromSet(id)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['songs'] });
      void qc.invalidateQueries({ queryKey: ['song'] });
      void qc.invalidateQueries({ queryKey: qk.set });
    },
  });
}
