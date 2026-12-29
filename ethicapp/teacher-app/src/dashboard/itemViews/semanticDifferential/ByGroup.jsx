import { useTranslation } from '../../../i18n/useTranslation.js';
import { isSelected, selectionLabel } from '../selection.js';
import GroupFiguresText from './GroupFiguresText.jsx';
import { groupDots, groupName } from './groupFigures.js';

// Where a value sits on a group's track, from 0 % (1) to 100 % (the last
// point).
function position(value, range) {
  return range > 1 ? ((value - 1) / (range - 1)) * 100 : 50;
}

/**
 * A semantic differential's "Por grupo" (frame J), in a team phase: for
 * each group, its members' values as dots on the scale, the group's mean
 * as a tick, and its mean and coefficient of variation, marked over 0.5.
 * A group's name selects its members, and a dot the members behind it
 * (#1533).
 * @param {{
 *   definition: object,
 *   statistics: object,
 *   selection: object|null,
 *   onSelect: (selection: object) => void
 * }} props - see registry.js.
 */
export default function ByGroup({ definition, statistics, selection, onSelect }) {
  const { t } = useTranslation();
  const range = statistics.distribution.length;

  const select = (label, participantIds) => onSelect({
    itemKey: definition.itemKey,
    label,
    participantIds: [...participantIds]
  });

  return (
    <figure className="item-sd-groups mb-0">
      <figcaption className="visually-hidden">{t('dashboard_sd_groups_alt', { range })}</figcaption>
      <div className="item-sd-group-row item-sd-group-scale small text-body-secondary" aria-hidden="true">
        <span />
        <span className="item-sd-group-poles">
          <span>{definition.leftPole ? `1 · ${definition.leftPole}` : '1'}</span>
          <span className="text-end">{definition.rightPole ? `${range} · ${definition.rightPole}` : String(range)}</span>
        </span>
        <span />
      </div>
      <ul className="list-unstyled mb-0">
        {statistics.groups.map((group) => {
          const name = groupName(t, group);
          const groupLabel = selectionLabel(t, definition, name);
          return (
            <li className="item-sd-group-row" key={group.groupId ?? group.groupNumber}>
              <button
                type="button"
                className="btn btn-link btn-sm p-0 text-start item-sd-group-name"
                aria-pressed={isSelected(selection, definition, groupLabel)}
                onClick={() => select(groupLabel, group.participantIds)}
              >
                {name}
              </button>
              <span className="item-sd-group-track">
                {group.mean !== null && (
                  <span className="item-sd-group-tick" style={{ left: `${position(group.mean, range)}%` }} aria-hidden="true" />
                )}
                {groupDots(group).map((dot) => {
                  const label = selectionLabel(t, definition, `${name} · ${dot.value}`);
                  return (
                    <button
                      type="button"
                      key={dot.value}
                      className="item-sd-group-dot"
                      style={{ left: `${position(dot.value, range)}%` }}
                      aria-pressed={isSelected(selection, definition, label)}
                      aria-label={t('dashboard_sd_group_dot', { group: name, value: dot.value, count: dot.participantIds.length })}
                      onClick={() => select(label, dot.participantIds)}
                    >
                      {dot.value}
                      {dot.participantIds.length > 1 && (
                        <span className="item-sd-group-dot-count" aria-hidden="true">{`×${dot.participantIds.length}`}</span>
                      )}
                    </button>
                  );
                })}
              </span>
              <GroupFiguresText group={group} />
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
