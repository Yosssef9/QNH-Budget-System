import { createContext, useContext, useMemo } from 'react';
import { createExecutiveReviewApi } from '../../api/cfoPackageReview.api';
import { executiveReviewText } from './executiveReviewPresentation';

const contextFor = (stage, displayStage = stage) => ({
  stage, displayStage,
  reviewKey: stage === 'CEO' ? 'ceo-package-review' : 'cfo-package-review',
  reviewApi: createExecutiveReviewApi(stage),
  reviewText: value => executiveReviewText(value, displayStage),
});
const ExecutiveReviewContext = createContext(contextFor('CFO'));
export function ExecutiveReviewProvider({stage = 'CFO', displayStage = stage, children}) {
  const value = useMemo(() => contextFor(stage, displayStage), [stage, displayStage]);
  return <ExecutiveReviewContext.Provider value={value}>{children}</ExecutiveReviewContext.Provider>;
}
export const useExecutiveReview = () => useContext(ExecutiveReviewContext);
