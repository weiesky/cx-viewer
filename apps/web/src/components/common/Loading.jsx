import React, { useMemo } from 'react';
import orbitingUrl from '../../img/codex/orbiting.svg';
import shimmerUrl from '../../img/codex/shimmer.svg';
import styles from './Loading.module.css';

const SIZE_PX = { small: 20, default: 32, large: 48 };

// Shared non-chat spinner. Use <object> because some WebViews rasterize
// SMIL sprites in <img> at the first frame.
// Sizes: small=20 / default=32 / large=48.
// Two usages:
//   Bare spinner (default): <Loading size="large" />
//   Wrapper mode (the content-overlay successor to antd <Spin spinning={x}>):
//     <Loading spinning={x}>{children}</Loading>
export default function Loading({ size = 'default', spinning = true, className, style, children }) {
  const url = useMemo(() => (Math.random() < 0.5 ? orbitingUrl : shimmerUrl), []);
  const px = SIZE_PX[size] || SIZE_PX.default;

  const spinner = (
    <span
      className={`${styles.loading}${className ? ' ' + className : ''}`}
      style={{ width: px, height: px, ...style }}
    >
      <object type="image/svg+xml" data={url} width={px} height={px} aria-hidden="true" tabIndex={-1} />
    </span>
  );

  // No children: bare spinner.
  if (children === undefined || children === null) {
    return spinning ? spinner : null;
  }

  // Wrapper mode: overlay a translucent mask + centered spinner on the children;
  // when spinning=false only the children render.
  return (
    <span className={styles.spinContainer}>
      {children}
      {spinning && (
        <span className={styles.spinOverlay}>
          <span className={styles.loading} style={{ width: px, height: px }}>
            <object type="image/svg+xml" data={url} width={px} height={px} aria-hidden="true" tabIndex={-1} />
          </span>
        </span>
      )}
    </span>
  );
}
