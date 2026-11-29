import { useEffect, useRef, useState } from 'react';
import styles from './ClientReviews.module.css';

// Real Google reviews from Wraptors Dubai clients, lightly cleaned up for
// spacing/punctuation only; owner replies are left out. Rating-only reviews
// (no written text) aren't shown. No star ratings or totals are shown.
const REVIEWS = [
  {
    name: 'Ayman Hallak',
    text: "Had a great experience with Wraptors Dubai! Brought in my Range Rover Vogue for matte black PPF, window tints, and a full blackout package, and I couldn't be happier with how it turned out.",
    tag: 'Range Rover Vogue · PPF & Tint',
  },
  {
    name: 'Danny Kravchuk',
    text: 'Had an amazing experience bringing my Mercedes S-Class to Wraptors Dubai! Absolutely perfect customer service, spotless and insanely modern facility! Definitely one of a kind experience and service! Would highly recommend!!',
    tag: 'Mercedes S-Class',
  },
  {
    name: 'Rohan Sharma',
    text: 'I saw them in Miami and Canada, now they are in Dubai, so got my car color change from them.',
    tag: 'Colour Change Wrap',
  },
  {
    name: 'Burhan',
    text: "Great to see a Canadian brand out here in the UAE!! I've always taken my cars, whether in Toronto or Dubai. They're finishing up my SL 55, when it's done will post pictures!",
    tag: 'Mercedes SL 55',
  },
];

function GoogleG(props) {
  return (
    <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true" {...props}>
      <path fill="#4285F4" d="M45.1 24.5c0-1.6-.14-3.15-.4-4.64H24v9.02h11.84c-.51 2.76-2.07 5.1-4.4 6.67v5.53h7.12C42.62 37.06 45.1 31.28 45.1 24.5z" />
      <path fill="#34A853" d="M24 46c5.94 0 10.92-1.97 14.56-5.32l-7.12-5.53c-1.97 1.33-4.5 2.11-7.44 2.11-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z" />
      <path fill="#FBBC05" d="M11.69 28.19c-.44-1.33-.69-2.75-.69-4.19s.25-2.86.69-4.19v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.89l7.35-5.7z" />
      <path fill="#EA4335" d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.11l7.35 5.7c1.73-5.2 6.58-9.06 12.31-9.06z" />
    </svg>
  );
}

function ReviewCard({ review }) {
  const [expanded, setExpanded] = useState(false);
  // "Read more" only when the 3-line clamp actually hides text (short
  // reviews fit). Re-measured on resize; while expanded, keep the button.
  const [clamped, setClamped] = useState(true);
  const textRef = useRef(null);
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!el.classList.contains(styles.reviewTextExpanded)) {
        setClamped(el.scrollHeight > el.clientHeight + 1);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <article className={styles.card}>
      <div className={styles.cardTop}>
        <span className={styles.avatar} aria-hidden="true">{review.name.charAt(0)}</span>
        <span className={styles.reviewerName}>{review.name}</span>
        <GoogleG className={styles.cardGoogleG} />
      </div>
      <p ref={textRef} className={`${styles.reviewText} ${expanded ? styles.reviewTextExpanded : ''}`}>
        {review.text}
      </p>
      {(clamped || expanded) && (
        <button
          type="button"
          className={styles.readMore}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
      <div className={styles.cardFooter}>
        <span className={styles.reviewTag}>{review.tag.toUpperCase()}</span>
      </div>
    </article>
  );
}

export default function ClientReviews() {
  const headerRef = useRef(null);
  const summaryRef = useRef(null);
  const trackRef = useRef(null);

  useEffect(() => {
    const targets = [headerRef.current, summaryRef.current, trackRef.current].filter(Boolean);
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add(styles.visible);
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    targets.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section className={styles.section}>
      <div className={styles.inner}>
        <div ref={headerRef} className={`${styles.header} ${styles.animUp}`}>
          <span className={styles.label}>Wraptors Dubai Client Experiences</span>
          <h2 className={styles.title}>OUR REVIEWS.</h2>
          <p className={styles.sub}>
            Reviews from our Dubai clients on Google.
          </p>
        </div>

        <div ref={summaryRef} className={`${styles.summaryBar} ${styles.animUp}`}>
          <div className={styles.summaryLeft}>
            <GoogleG className={styles.summaryGoogleG} />
            <div className={styles.summaryText}>
              <span className={styles.summarySource}>Google Reviews</span>
            </div>
          </div>
        </div>

        <div ref={trackRef} className={`${styles.track} ${styles.animUp}`}>
          {REVIEWS.map((review) => (
            <ReviewCard key={review.name} review={review} />
          ))}
        </div>
      </div>
    </section>
  );
}
