import { useId } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { newDesignTarget } from '../../designs/designLinks.js';
import { activityLaunchTarget } from '../model/index.js';

/**
 * The page of a teacher with no activities yet (#1579, epic #1503), in place
 * of "En curso", as the AngularJS `activities-empty-page` component (#1053,
 * frame E): what an activity is, then the steps to a first one. "Prepara un
 * diseño" is left out when the teacher already has a design ready to launch
 * (`showDesignStep`, from designStepNeeded); the remaining step then has no
 * number. The home (#1584) can show it too.
 */
export default function ActivitiesEmptyPage({ showDesignStep }) {
  const { t } = useTranslation();
  const titleId = useId();

  return (
    <section className="activities-empty-page" aria-labelledby={titleId}>
      <h3 id={titleId} className="activities-empty-page-title">{t('activities_empty_page_title')}</h3>
      <p className="activities-empty-page-intro">{t('activities_empty_page_intro')}</p>

      <ol className="activities-empty-steps" aria-label={t('activities_empty_page_steps_label')}>
        {showDesignStep && (
          <li className="activities-empty-step">
            <h4 className="activities-empty-step-title">
              <span className="activities-empty-step-number">1.</span> {t('activities_empty_page_design_title')}
            </h4>
            <p className="activities-empty-step-hint">{t('activities_empty_page_design_hint')}</p>
            <DesignLink target={newDesignTarget()} className="btn btn-outline-secondary btn-sm">
              <i className="fa fa-plus" aria-hidden="true" /> {t('designs_new')}
            </DesignLink>
          </li>
        )}
        <li className="activities-empty-step">
          <h4 className="activities-empty-step-title">
            {showDesignStep && <><span className="activities-empty-step-number">2.</span>{' '}</>}
            {t('activities_empty_page_launch_title')}
          </h4>
          <p className="activities-empty-step-hint">{t('activities_empty_page_launch_hint')}</p>
          <DesignLink target={activityLaunchTarget()} className="btn btn-primary btn-sm">
            <i className="fa fa-rocket" aria-hidden="true" /> {t('activities_launch')}
          </DesignLink>
        </li>
      </ol>
    </section>
  );
}
