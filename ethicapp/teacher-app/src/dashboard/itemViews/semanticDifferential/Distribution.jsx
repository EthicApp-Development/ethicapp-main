import { useTranslation } from '../../../i18n/useTranslation.js';
import { figure } from '../figures.js';
import { selectionLabel, isSelected } from '../selection.js';
import SemanticDifferentialFigures from './SemanticDifferentialFigures.jsx';

/**
 * A semantic differential's "Distribución" (frame G): a bar per point of
 * the scale with how many participants picked it, the poles under the
 * scale, the mean as a dashed line, and the mean, the standard deviation,
 * the coefficient of variation and the justifications under it. Each bar is
 * a button that selects the participants behind it (#1533).
 * @param {{
 *   definition: object,
 *   statistics: object,
 *   selection: object|null,
 *   onSelect: (selection: object) => void
 * }} props - see registry.js.
 */
export default function Distribution({ definition, statistics, selection, onSelect }) {
  const { t } = useTranslation();
  const { distribution, count, mean } = statistics;
  const range = distribution.length;
  const largest = Math.max(1, ...distribution.map((point) => point.count));
  const points = distribution.map((point) => `${point.value}: ${point.count}`).join(', ');

  return (
    <figure className="item-sd-distribution mb-0">
      <figcaption className="visually-hidden">
        {t('dashboard_sd_distribution_alt', { count, range, points, mean: figure(mean) })}
      </figcaption>
      <div className="item-sd-plot" style={{ '--item-sd-points': range }}>
        {mean !== null && range > 0 && (
          <div className="item-sd-mean" style={{ left: `${((mean - 0.5) / range) * 100}%` }} aria-hidden="true">
            <span className="item-sd-mean-label">{`x̄ ${figure(mean)}`}</span>
          </div>
        )}
        {distribution.map((point) => {
          const label = selectionLabel(t, definition, String(point.value));
          const participantIds = [...point.participantIds];
          const select = () => onSelect({ itemKey: definition.itemKey, label, participantIds });
          return (
            <button
              type="button"
              key={point.value}
              className="item-sd-bar"
              aria-pressed={isSelected(selection, definition, label)}
              aria-label={t('dashboard_sd_point_button', { value: point.value, count: point.count })}
              onClick={select}
            >
              <span className="item-sd-bar-track">
                <span
                  className="item-sd-bar-fill"
                  style={{
                    height: `${(point.count / largest) * 100}%`,
                    '--item-share': count > 0 ? point.count / count : 0
                  }}
                >
                  <span className="item-sd-bar-count">{point.count}</span>
                </span>
              </span>
              <span className="item-sd-bar-value">{point.value}</span>
            </button>
          );
        })}
      </div>
      {(definition.leftPole || definition.rightPole) && (
        <div className="item-sd-poles small text-body-secondary">
          <span>{definition.leftPole && `← ${definition.leftPole}`}</span>
          <span className="text-end">{definition.rightPole && `${definition.rightPole} →`}</span>
        </div>
      )}
      <SemanticDifferentialFigures statistics={statistics} />
    </figure>
  );
}
