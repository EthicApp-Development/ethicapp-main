// An item this version of the app cannot show (itemRenderers.js, #1377): a
// type without a renderer, or a definition its renderer does not read. The
// phase's other items still show, and the first item's place keeps the
// phase's chat button, which the app passes as `chatAction`.
export default function UnavailableItemView({ chatAction, t }) {
  return (
    <article>
      <div className="alert alert-secondary py-2 mb-2" role="note">
        {t('sessionDetail.itemUnavailable')}
      </div>
      {chatAction ? <div className="d-flex justify-content-end">{chatAction}</div> : null}
      <hr className="my-3" />
    </article>
  );
}
