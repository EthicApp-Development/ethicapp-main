import { Link } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';
import { homeCards } from './homeCards.js';

/**
 * The home's launcher (#1584, epic #1503): six photo cards in one row from
 * 992 px, three below it and two on a phone, as the AngularJS home draws them
 * (epic #1093, decision of 2026-11-04). Each card is a router link; its
 * caption names it, so the photo has no text of its own.
 */
export default function HomeCards({ cards = homeCards() }) {
  const { t } = useTranslation();

  return (
    <ul className="home-card-grid" aria-label={t('teacher_workbench')}>
      {cards.map((card) => (
        <li key={card.id}>
          <Link to={card.target} className="home-card" data-card={card.id}>
            <img src={card.imageSrc} alt="" className="home-card-image" />
            <span className="home-card-caption">{t(card.labelKey)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
