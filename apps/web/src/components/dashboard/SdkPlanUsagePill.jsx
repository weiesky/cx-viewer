import React, { useEffect, useState } from 'react';
import UsageWindowPill from './UsageWindowPill';
import { apiUrl } from '../../utils/apiUrl';

function hasUsageWindows(usage) {
  return Array.isArray(usage?.windows) && usage.windows.length > 0
    && usage.windows.every(w => Number.isFinite(w?.utilization) && w.utilization >= 0);
}

export default function SdkPlanUsagePill({ usageRef }) {
  const [planUsage, setPlanUsage] = useState(() => usageRef?.current ?? null);
  const [stale, setStale] = useState(() => !!usageRef?.current);
  useEffect(() => {
    const controller = new AbortController();
    const instance = new URLSearchParams(window.location.search).get('instance');
    const url = apiUrl('/api/sdk-plan-usage');
    let timer;
    const refresh = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) throw new Error('Plan usage unavailable');
        const data = await res.json();
        if (controller.signal.aborted || new URLSearchParams(window.location.search).get('instance') !== instance) return;
        const usage = data.planUsage;
        if ((instance && data.instanceKey !== instance) || (usage !== null && !hasUsageWindows(usage))) {
          throw new Error('Invalid plan usage response');
        }
        if (usageRef) usageRef.current = usage;
        setPlanUsage(usage);
        setStale(false);
      } catch {
        if (!controller.signal.aborted) setStale(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 60000);
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [usageRef]);
  return <UsageWindowPill planUsage={planUsage} stale={stale} />;
}
