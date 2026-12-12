import { Injectable, signal } from '@angular/core';

import { supabase } from '../supabase/supabase-client';
import { MetricSource, PlatformType } from '../../shared/models/domain.models';

export interface PlatformOAuthState {
  platform: PlatformType;
  status: 'disconnected' | 'connecting' | 'connected';
  accountHandle: string | null;
  scopes: string[];
  connectedAt: string | null;
  /** Snapchat uses self-reported / manual export rather than OAuth. */
  mode: 'oauth_mock' | 'declared_manual';
  declaredFollowers?: number | null;
  declaredStoryViews?: number | null;
}

export interface ActiveIgStory {
  id: string;
  caption: string;
  postedAt: string;
  expiresInHours: number;
  views: number;
  reach: number;
  swipeUps: number;
}

export interface TrackedDeliverableAsset {
  deliverableId: string;
  platform: PlatformType;
  trackingType: 'post_url' | 'ig_story' | 'snapchat_manual';
  postUrl: string | null;
  externalPostId: string | null;
  syncIntervalLabel: string;
  lastSyncedAt: string;
  source: MetricSource;
  metrics: {
    reach: number;
    impressions: number;
    views: number;
    likes: number;
    comments: number;
    shares: number;
    saves: number;
    swipeUps: number;
    vcr: number;
    emv: number;
  };
  snapshots: { capturedAt: string; views: number; likes: number; reach: number }[];
}

export interface ParsedPostReference {
  platform: PlatformType;
  externalId: string;
  normalizedUrl: string;
}

const READ_ONLY_SCOPES: Record<PlatformType, string[]> = {
  instagram: ['instagram_basic', 'instagram_manage_insights'],
  tiktok: ['user.info.stats', 'video.list'],
  youtube: ['youtube.readonly', 'yt-analytics.readonly'],
  snapchat: ['manual_export'],
};

const STORAGE_CONN_KEY = 'ims.mock.platform_connections.v1';
const STORAGE_TRACK_KEY = 'ims.mock.tracked_assets.v1';

/**
 * Mock Social API & Performance Sync Adapter (V1 — pre-App Review).
 *
 * Simulates per-creator OAuth connections, post URL / active IG Story
 * matching, manual Snapchat declarations, and periodic metric_snapshots
 * ingestion. Designed with clean boundaries so real Meta / TikTok /
 * Google Edge Function calls can swap in without changing UI components.
 */
@Injectable({ providedIn: 'root' })
export class SocialPerformanceService {
  /** Reactive map of tracked deliverables (deliverableId -> asset state). */
  readonly trackedAssets = signal<Record<string, TrackedDeliverableAsset>>(
    this.readStorage(STORAGE_TRACK_KEY, {}),
  );

  /** Reactive map of creator connections (creatorKey -> platform -> state). */
  readonly creatorConnections = signal<
    Record<string, Record<PlatformType, PlatformOAuthState>>
  >(this.readStorage(STORAGE_CONN_KEY, {}));

  getConnectionsForCreator(creatorKey: string, handle?: string | null): Record<PlatformType, PlatformOAuthState> {
    const existing = this.creatorConnections()[creatorKey];
    if (existing) return existing;

    const cleanHandle = handle || '@creator';
    return {
      instagram: {
        platform: 'instagram',
        status: 'disconnected',
        accountHandle: cleanHandle,
        scopes: READ_ONLY_SCOPES.instagram,
        connectedAt: null,
        mode: 'oauth_mock',
      },
      tiktok: {
        platform: 'tiktok',
        status: 'disconnected',
        accountHandle: cleanHandle,
        scopes: READ_ONLY_SCOPES.tiktok,
        connectedAt: null,
        mode: 'oauth_mock',
      },
      youtube: {
        platform: 'youtube',
        status: 'disconnected',
        accountHandle: cleanHandle,
        scopes: READ_ONLY_SCOPES.youtube,
        connectedAt: null,
        mode: 'oauth_mock',
      },
      snapchat: {
        platform: 'snapchat',
        status: 'disconnected',
        accountHandle: cleanHandle,
        scopes: READ_ONLY_SCOPES.snapchat,
        connectedAt: null,
        mode: 'declared_manual',
      },
    };
  }

  /** Simulates an OAuth read-only handshake for IG / TikTok / YouTube. */
  async connectPlatformMock(
    creatorKey: string,
    platform: PlatformType,
    handle?: string | null,
    influencerId?: string | null,
  ): Promise<PlatformOAuthState> {
    const current = this.getConnectionsForCreator(creatorKey, handle);
    this.saveCreatorConnections(creatorKey, {
      ...current,
      [platform]: { ...current[platform], status: 'connecting' },
    });

    await new Promise((r) => setTimeout(r, 750));

    const nextState: PlatformOAuthState = {
      ...current[platform],
      status: 'connected',
      accountHandle: handle || current[platform].accountHandle || '@creator',
      scopes: READ_ONLY_SCOPES[platform],
      connectedAt: new Date().toISOString(),
    };

    this.saveCreatorConnections(creatorKey, {
      ...current,
      [platform]: nextState,
    });

    // Best-effort DB persistence when a valid influencer UUID is available.
    if (influencerId && this.isUuid(influencerId)) {
      await supabase
        .from('platform_connections')
        .upsert(
          {
            influencer_id: influencerId,
            platform,
            provider:
              platform === 'instagram'
                ? 'meta_ig_login'
                : platform === 'tiktok'
                  ? 'tiktok_login_kit'
                  : platform === 'youtube'
                    ? 'google_oauth'
                    : 'manual_export',
            external_user_id: nextState.accountHandle,
            scopes: nextState.scopes,
            status: 'active',
            last_sync_at: nextState.connectedAt,
          },
          { onConflict: 'influencer_id,platform' },
        )
        .then(() => null, () => null);
    }

    return nextState;
  }

  /** Records self-reported Snapchat metrics during consent. */
  saveSnapchatDeclaration(
    creatorKey: string,
    followers: number,
    storyViews: number,
    handle?: string | null,
  ): PlatformOAuthState {
    const current = this.getConnectionsForCreator(creatorKey, handle);
    const nextState: PlatformOAuthState = {
      ...current.snapchat,
      status: 'connected',
      accountHandle: handle || current.snapchat.accountHandle || '@creator',
      connectedAt: new Date().toISOString(),
      declaredFollowers: followers,
      declaredStoryViews: storyViews,
    };
    this.saveCreatorConnections(creatorKey, { ...current, snapchat: nextState });
    return nextState;
  }

  disconnectPlatform(creatorKey: string, platform: PlatformType): void {
    const current = this.getConnectionsForCreator(creatorKey);
    this.saveCreatorConnections(creatorKey, {
      ...current,
      [platform]: {
        ...current[platform],
        status: 'disconnected',
        connectedAt: null,
      },
    });
  }

  /** Parses IG Reel/Post, TikTok, or YouTube Shorts/Video URLs or raw IDs. */
  parsePostUrl(raw: string, fallbackPlatform: PlatformType = 'instagram'): ParsedPostReference | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const igMatch = trimmed.match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
    if (igMatch?.[1]) {
      return {
        platform: 'instagram',
        externalId: igMatch[1],
        normalizedUrl: trimmed.startsWith('http') ? trimmed : `https://www.${trimmed}`,
      };
    }

    const ttMatch = trimmed.match(/tiktok\.com\/@[^/]+\/video\/(\d+)/i);
    if (ttMatch?.[1]) {
      return {
        platform: 'tiktok',
        externalId: ttMatch[1],
        normalizedUrl: trimmed.startsWith('http') ? trimmed : `https://www.${trimmed}`,
      };
    }

    const ytMatch = trimmed.match(/(?:youtube\.com\/(?:shorts\/|watch\?v=)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
    if (ytMatch?.[1]) {
      return {
        platform: 'youtube',
        externalId: ytMatch[1],
        normalizedUrl: trimmed.startsWith('http') ? trimmed : `https://${trimmed}`,
      };
    }

    // Raw Post ID fallback (e.g. "C9xK2mLpQ1r" or "7412984712984")
    if (/^[A-Za-z0-9_-]{5,}$/.test(trimmed)) {
      return {
        platform: fallbackPlatform,
        externalId: trimmed,
        normalizedUrl: trimmed,
      };
    }

    return null;
  }

  /** Returns simulated active 24h Instagram Stories for a creator. */
  listActiveIgStories(handle: string): ActiveIgStory[] {
    const clean = handle || '@creator';
    return [
      {
        id: `story_${this.hashSeed(clean + '_1')}`,
        caption: `${clean} · Sponsored Unboxing Hook (9:16 Story #1)`,
        postedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
        expiresInHours: 21,
        views: 48_400,
        reach: 41_900,
        swipeUps: 1_420,
      },
      {
        id: `story_${this.hashSeed(clean + '_2')}`,
        caption: `${clean} · CTA Link Sticker Frame (9:16 Story #2)`,
        postedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
        expiresInHours: 22,
        views: 39_150,
        reach: 34_800,
        swipeUps: 2_180,
      },
    ];
  }

  /**
   * Simulates fetching performance metrics from the platform API for a linked
   * post URL or active IG Story, appends a snapshot, and persists to Supabase
   * `asset_metrics` when deliverableId is a valid UUID.
   */
  async syncDeliverableMetrics(params: {
    deliverableId: string;
    platform: PlatformType;
    trackingType: 'post_url' | 'ig_story';
    postUrl: string | null;
    externalPostId: string;
    fee?: number | null;
    storySeed?: ActiveIgStory | null;
  }): Promise<TrackedDeliverableAsset> {
    await new Promise((r) => setTimeout(r, 650));

    const prev = this.trackedAssets()[params.deliverableId];
    const seed = this.hashSeed(params.externalPostId);
    const growth = prev ? 1.04 + ((seed % 7) * 0.01) : 1;

    const baseViews = params.storySeed
      ? params.storySeed.views
      : prev
        ? Math.round(prev.metrics.views * growth)
        : 85_000 + (seed % 420_000);

    const reach = params.storySeed
      ? params.storySeed.reach
      : Math.round(baseViews * 0.84);
    const impressions = Math.round(baseViews * 1.18);
    const likes = params.storySeed
      ? Math.round(baseViews * 0.032)
      : Math.round(baseViews * (0.055 + (seed % 4) * 0.01));
    const comments = Math.round(likes * 0.045);
    const shares = Math.round(likes * 0.08);
    const saves = Math.round(likes * 0.14);
    const swipeUps = params.storySeed ? params.storySeed.swipeUps : Math.round(baseViews * 0.012);
    const vcr = Number((38 + (seed % 28)).toFixed(1));
    const emv = Number(((baseViews / 1000) * 14.5).toFixed(2));
    const now = new Date().toISOString();

    const next: TrackedDeliverableAsset = {
      deliverableId: params.deliverableId,
      platform: params.platform,
      trackingType: params.trackingType,
      postUrl: params.postUrl,
      externalPostId: params.externalPostId,
      syncIntervalLabel: params.trackingType === 'ig_story' ? 'Every 1h (24h window)' : 'Every 6h (auto)',
      lastSyncedAt: now,
      source: 'api',
      metrics: {
        reach,
        impressions,
        views: baseViews,
        likes,
        comments,
        shares,
        saves,
        swipeUps,
        vcr,
        emv,
      },
      snapshots: [
        ...(prev?.snapshots ?? []).slice(-9),
        { capturedAt: now, views: baseViews, likes, reach },
      ],
    };

    this.saveTrackedAsset(params.deliverableId, next);

    if (this.isUuid(params.deliverableId)) {
      const engagements = likes + comments + shares;
      const cpe =
        params.fee && engagements > 0
          ? Number((params.fee / engagements).toFixed(4))
          : null;
      await supabase
        .from('asset_metrics')
        .insert({
          deliverable_id: params.deliverableId,
          platform: params.platform,
          reach,
          impressions,
          views: baseViews,
          likes,
          comments,
          shares,
          saves,
          swipe_ups: swipeUps,
          vcr,
          cpe,
          emv,
          source: 'api',
        })
        .then(() => null, () => null);
    }

    return next;
  }

  /** Saves manual/declared Snapchat performance metrics for a deliverable. */
  async saveManualSnapchatMetrics(params: {
    deliverableId: string;
    views: number;
    reach: number;
    swipeUps: number;
    likes: number;
    fee?: number | null;
  }): Promise<TrackedDeliverableAsset> {
    const now = new Date().toISOString();
    const emv = Number(((params.views / 1000) * 12.0).toFixed(2));
    const prev = this.trackedAssets()[params.deliverableId];

    const next: TrackedDeliverableAsset = {
      deliverableId: params.deliverableId,
      platform: 'snapchat',
      trackingType: 'snapchat_manual',
      postUrl: null,
      externalPostId: 'manual_snap_report',
      syncIntervalLabel: 'Manual / Creator Export',
      lastSyncedAt: now,
      source: 'manual',
      metrics: {
        reach: params.reach,
        impressions: Math.round(params.views * 1.1),
        views: params.views,
        likes: params.likes,
        comments: 0,
        shares: 0,
        saves: 0,
        swipeUps: params.swipeUps,
        vcr: 44.0,
        emv,
      },
      snapshots: [
        ...(prev?.snapshots ?? []).slice(-9),
        { capturedAt: now, views: params.views, likes: params.likes, reach: params.reach },
      ],
    };

    this.saveTrackedAsset(params.deliverableId, next);

    if (this.isUuid(params.deliverableId)) {
      await supabase
        .from('asset_metrics')
        .insert({
          deliverable_id: params.deliverableId,
          platform: 'snapchat',
          reach: params.reach,
          impressions: next.metrics.impressions,
          views: params.views,
          likes: params.likes,
          swipe_ups: params.swipeUps,
          emv,
          source: 'manual',
        })
        .then(() => null, () => null);
    }

    return next;
  }

  private saveCreatorConnections(
    creatorKey: string,
    state: Record<PlatformType, PlatformOAuthState>,
  ): void {
    const next = { ...this.creatorConnections(), [creatorKey]: state };
    this.creatorConnections.set(next);
    this.writeStorage(STORAGE_CONN_KEY, next);
  }

  private saveTrackedAsset(deliverableId: string, asset: TrackedDeliverableAsset): void {
    const next = { ...this.trackedAssets(), [deliverableId]: asset };
    this.trackedAssets.set(next);
    this.writeStorage(STORAGE_TRACK_KEY, next);
  }

  private hashSeed(input: string): number {
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }

  private isUuid(val: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  }

  private readStorage<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }

  private writeStorage(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore quota/private-mode storage errors
    }
  }
}
