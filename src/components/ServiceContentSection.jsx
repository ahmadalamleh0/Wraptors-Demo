import { Link } from 'react-router-dom';
import styles from './ServiceContentSection.module.css';
import { ARTICLE_IMAGES } from '../data/articleImages';
import { useReveal } from '../lib/useReveal';

// "Text section" added to a service page in the CMS: an H2 with paragraphs,
// H3 sub-headings, bullet lists, images and links, in the order the editor
// arranged them. Same dark editorial system as the "in Dubai" section.
// Images are keys from the site's image library (bundled photos + CMS uploads).
export default function ServiceContentSection({ section }) {
  const [ref, visible] = useReveal(0.12);
  return (
    <section ref={ref} className={`${styles.section} ${visible ? styles.visible : ''}`}>
      <div className={styles.inner}>
        {section.eyebrow && <span className={styles.eyebrow}>{section.eyebrow}</span>}
        <h2 className={styles.heading}>{section.heading}</h2>
        {section.blocks.map((b, i) => <Block key={i} block={b} />)}
      </div>
    </section>
  );
}

function Block({ block: b }) {
  switch (b.kind) {
    case 'paragraph':
      return <p className={styles.paragraph}>{b.text}</p>;
    case 'subheading':
      return <h3 className={styles.subheading}>{b.text}</h3>;
    case 'list':
      return (
        <ul className={styles.points}>
          {b.items.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
      );
    case 'image': {
      const src = ARTICLE_IMAGES[b.image];
      if (!src) return null;
      return (
        <figure className={styles.figure}>
          <img src={src} alt={b.decorative ? '' : (b.alt ?? '')} className={styles.image} loading="lazy" />
        </figure>
      );
    }
    case 'links':
      return (
        <div className={styles.links}>
          {b.links.map((l, i) => (/^https:\/\//.test(l.to)
            ? <a key={i} href={l.to} className={styles.link} target="_blank" rel="noopener noreferrer">{l.label} <span aria-hidden="true">→</span></a>
            : <Link key={i} to={l.to} className={styles.link}>{l.label} <span aria-hidden="true">→</span></Link>))}
        </div>
      );
    default:
      return null;
  }
}
