import { Fragment } from 'react';
import ServiceIntroSection from './ServiceIntroSection';
import ServiceProcess from './ServiceProcess';
import ServiceDetails from './ServiceDetails';
import QuoteSection from './QuoteSection';
import AftercareSection from './AftercareSection';
import ServiceFaqSection from './ServiceFaqSection';
import RelatedInsights from './RelatedInsights';
import { ServiceContentSection } from '../lib/servicePageContent';
import { lines } from '../data/servicePageSections';

// Shared rendering for the CMS-driven service pages (content model:
// src/data/servicePageSections.js). Each page component renders its own
// built-in sections; the section types every page can show (statement,
// process, text section and the shared page parts) render here.

// Text with manual line breaks as <br />, optionally classed.
export function Lines({ text, brClassName, spaced = false }) {
  return lines(text).map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br className={brClassName} />}
      {i > 0 && spaced ? ' ' : null}
      {line}
    </Fragment>
  ));
}

export function SharedSection({ section: s, serviceId, learnCategory }) {
  switch (s.type) {
    case 'intro':
      return <ServiceIntroSection kicker={s.kicker} statement={s.statement} description={s.description} options={s.options} />;
    case 'process':
      return <ServiceProcess eyebrow={s.eyebrow} heading={s.heading} steps={s.steps} />;
    case 'content':
      return <ServiceContentSection section={s} />;
    case 'details':
      return <ServiceDetails service={serviceId} />;
    case 'quote':
      return (
        <QuoteSection
          id="cta"
          initialService={serviceId}
          {...(s.title ? { title: s.title } : {})}
          subtitle={s.subtitle}
          compact
        />
      );
    case 'aftercare':
      return <AftercareSection service={serviceId} eyebrow={s.eyebrow} heading={s.heading} text={s.text} />;
    case 'faq':
      return <ServiceFaqSection service={serviceId} eyebrow={s.eyebrow} heading={s.heading} />;
    case 'insights':
      return learnCategory ? <RelatedInsights category={learnCategory} eyebrow={s.eyebrow} heading={s.heading} /> : null;
    default:
      return null;
  }
}
