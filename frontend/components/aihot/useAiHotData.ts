import { useEffect, useState } from 'react';
import {
  HubTab,
  NormalizedFeedItem,
  NormalizedHotStory,
  NormalizedTopic,
  asString,
  normalizeFeedItem,
  normalizeHotStory,
  normalizeTopicsPayload,
} from './aihotUtils';

/**
 * 按需懒加载 AIHOT 2.0 静态 JSON（ai-feed / ai-hot-stories / ai-topics）并带优雅回退。
 */
export function useAiHotData(activeTab: HubTab) {
  const [feedSelected, setFeedSelected] = useState<NormalizedFeedItem[]>([]);
  const [feedAll, setFeedAll] = useState<NormalizedFeedItem[]>([]);
  const [feedUpdatedAt, setFeedUpdatedAt] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [feedUnavailable, setFeedUnavailable] = useState(false);

  const [hotStories, setHotStories] = useState<NormalizedHotStory[]>([]);
  const [hotUpdatedAt, setHotUpdatedAt] = useState<string | null>(null);
  const [hotLoading, setHotLoading] = useState(false);
  const [hotLoaded, setHotLoaded] = useState(false);
  const [hotUnavailable, setHotUnavailable] = useState(false);

  const [topics, setTopics] = useState<NormalizedTopic[]>([]);
  const [topicsUpdatedAt, setTopicsUpdatedAt] = useState<string | null>(null);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsLoaded, setTopicsLoaded] = useState(false);
  const [topicsUnavailable, setTopicsUnavailable] = useState(false);

  useEffect(() => {
    if (activeTab !== 'feed' || feedLoaded) return;
    let alive = true;
    setFeedLoading(true);
    setFeedUnavailable(false);

    const load = async () => {
      try {
        const res = await fetch('/data/ai-feed.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (!alive) return;
          const sel = Array.isArray(data?.selected)
            ? data.selected.map((it: any, i: number) => normalizeFeedItem(it, i))
            : [];
          const all = Array.isArray(data?.all)
            ? data.all.map((it: any, i: number) => normalizeFeedItem(it, i))
            : sel;
          setFeedSelected(sel);
          setFeedAll(all.length ? all : sel);
          setFeedUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
          setFeedLoaded(true);
          return;
        }
      } catch {
        /* fallback below */
      }

      try {
        const res = await fetch('/data/ai-selected.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (!alive) return;
          const items = Array.isArray(data?.items)
            ? data.items.map((it: any, i: number) => normalizeFeedItem(it, i))
            : [];
          setFeedSelected(items);
          setFeedAll(items);
          setFeedUpdatedAt(asString(data?.fetchedAt) || null);
          setFeedLoaded(true);
          return;
        }
      } catch {
        /* handled by unavailable state */
      }

      if (alive) {
        setFeedUnavailable(true);
        setFeedLoaded(true);
      }
    };

    load().finally(() => {
      if (alive) setFeedLoading(false);
    });

    return () => {
      alive = false;
    };
  }, [activeTab, feedLoaded]);

  useEffect(() => {
    if (activeTab !== 'hot' || hotLoaded) return;
    let alive = true;
    setHotLoading(true);
    setHotUnavailable(false);

    const load = async () => {
      for (const path of ['/data/ai-hot-stories.json', '/data/ai-hot.json']) {
        try {
          const res = await fetch(path, { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (!alive) return;
            const rawItems = Array.isArray(data?.items) ? data.items : [];
            const normalized = rawItems.slice(0, 10).map((it: any, i: number) => normalizeHotStory(it, i));
            setHotStories(normalized);
            setHotUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
            setHotLoaded(true);
            return;
          }
        } catch {
          /* try next fallback */
        }
      }
      if (alive) {
        setHotUnavailable(true);
        setHotLoaded(true);
      }
    };

    load().finally(() => {
      if (alive) setHotLoading(false);
    });

    return () => {
      alive = false;
    };
  }, [activeTab, hotLoaded]);

  useEffect(() => {
    if (activeTab !== 'topics' || topicsLoaded) return;
    let alive = true;
    setTopicsLoading(true);
    setTopicsUnavailable(false);

    fetch('/data/ai-topics.json', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('topics_missing');
        const data = await res.json();
        if (!alive) return;
        setTopics(normalizeTopicsPayload(data));
        setTopicsUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
        setTopicsLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setTopicsUnavailable(true);
        setTopicsLoaded(true);
      })
      .finally(() => {
        if (alive) setTopicsLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [activeTab, topicsLoaded]);

  return {
    feedSelected,
    feedAll,
    feedUpdatedAt,
    feedLoading,
    feedUnavailable,
    hotStories,
    hotUpdatedAt,
    hotLoading,
    hotUnavailable,
    topics,
    topicsUpdatedAt,
    topicsLoading,
    topicsUnavailable,
  };
}
