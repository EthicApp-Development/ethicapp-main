import { rowAnswer } from './detailData.js';
import ItemDetailList from './itemDetails/ItemDetailList.jsx';

/**
 * One participant's answers to a phase, in the response detail panel
 * (#1531), the port of the AngularJS `student-response-detail`: each item
 * through its type's detail, such as a semantic differential's scale, poles
 * and full justification. `row` is the participant's live table row, so new
 * answers show as they arrive; the panel's heading names them.
 * @param {{ phase: object, row: object }} props
 */
export default function ParticipantDetail({ phase, row }) {
  return <ItemDetailList items={phase.items} answersOf={(item) => [rowAnswer(row, item)]} />;
}
