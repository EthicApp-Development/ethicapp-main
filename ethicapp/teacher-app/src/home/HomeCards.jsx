import { useTranslation } from '../i18n/useTranslation.js';
import DesignLink from '../designs/DesignLink.jsx';
import { homeCards } from './homeCards.js';

/**
 * The home's launcher (#1584, epic #1503): six photo cards in one row from
 * 992 px, three below it and two on a phone, as the AngularJS home draws them
 * (epic #1093, decision of 2026-11-04). Each card is a link, through the
 * router to a React page and by a full navigation to an AngularJS one; its
 * caption names it, so the photo has no text of its own.
 */
export default function HomeCards({ cards = homeCards() }) {
  const { t } = useTranslation();

  return (
    <ul className="home-card-grid" aria-label={t('teacher_workbench')}>
      {cards.map((card) => (
        <li key={card.id}>
          <DesignLink target={card.target} className="home-card" data-card={card.id}>
            <img src={card.imageSrc} alt="" className="home-card-image" />
            <span className="home-card-caption">{t(card.labelKey)}</span>
          </DesignLink>
        </li>
      ))}
    </ul>
  );
}
