import React from 'react';
import ImageLightbox from './ImageLightbox';
import styles from './ChatImage.module.css';

export default function ChatImage({ src, alt, fallbackText, imgClassName, lightboxZIndex }) {
  const [failedSrc, setFailedSrc] = React.useState(null);
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  if (!src || failedSrc === src) {
    return <span className={styles.chatImageFallback}>{fallbackText}</span>;
  }
  return (
    <>
      <img
        src={src}
        alt={alt}
        className={imgClassName ? `${styles.chatImageImg} ${imgClassName}` : styles.chatImageImg}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        role="button"
        tabIndex={0}
        onClick={() => setLightboxOpen(true)}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          setLightboxOpen(true);
        }}
        onError={() => setFailedSrc(src)}
      />
      {lightboxOpen && (
        <ImageLightbox src={src} alt={alt} zIndex={lightboxZIndex} onClose={() => setLightboxOpen(false)} />
      )}
    </>
  );
}
