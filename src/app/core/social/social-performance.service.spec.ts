import { TestBed } from '@angular/core/testing';
import { SocialPerformanceService } from './social-performance.service';

describe('SocialPerformanceService', () => {
  let service: SocialPerformanceService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(SocialPerformanceService);
  });

  it('parses Instagram, TikTok, and YouTube URLs correctly', () => {
    const ig = service.parsePostUrl('https://www.instagram.com/reel/C9xK2mLpQ1r/');
    expect(ig).toEqual({
      platform: 'instagram',
      externalId: 'C9xK2mLpQ1r',
      normalizedUrl: 'https://www.instagram.com/reel/C9xK2mLpQ1r/',
    });

    const tt = service.parsePostUrl('https://www.tiktok.com/@maya/video/7412984712984');
    expect(tt?.platform).toBe('tiktok');
    expect(tt?.externalId).toBe('7412984712984');

    const yt = service.parsePostUrl('https://youtube.com/shorts/dQw4w9WgXcQ');
    expect(yt?.platform).toBe('youtube');
    expect(yt?.externalId).toBe('dQw4w9WgXcQ');
  });

  it('connects a mock OAuth platform with read-only scopes', async () => {
    const res = await service.connectPlatformMock('creator-1', 'instagram', '@maya');
    expect(res.status).toBe('connected');
    expect(res.scopes).toEqual(['instagram_basic', 'instagram_manage_insights']);
  });

  it('syncs deliverable metrics and appends snapshots', async () => {
    const first = await service.syncDeliverableMetrics({
      deliverableId: 'demo-deliv-1',
      platform: 'tiktok',
      trackingType: 'post_url',
      postUrl: 'https://www.tiktok.com/@maya/video/7412984712984',
      externalPostId: '7412984712984',
    });
    expect(first.source).toBe('api');
    expect(first.snapshots.length).toBe(1);
    expect(first.metrics.views).toBeGreaterThan(0);

    const second = await service.syncDeliverableMetrics({
      deliverableId: 'demo-deliv-1',
      platform: 'tiktok',
      trackingType: 'post_url',
      postUrl: 'https://www.tiktok.com/@maya/video/7412984712984',
      externalPostId: '7412984712984',
    });
    expect(second.snapshots.length).toBe(2);
    expect(second.metrics.views).toBeGreaterThanOrEqual(first.metrics.views);
  });

  it('records manual Snapchat metrics with manual source', async () => {
    const snap = await service.saveManualSnapchatMetrics({
      deliverableId: 'demo-deliv-2',
      views: 50000,
      reach: 42000,
      swipeUps: 1200,
      likes: 2100,
    });
    expect(snap.source).toBe('manual');
    expect(snap.platform).toBe('snapchat');
    expect(snap.metrics.views).toBe(50000);
  });
});
