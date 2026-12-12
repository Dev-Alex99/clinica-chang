import { useCallback, useState } from "react";

/** The outcome of the last action of the encounter workspace: an error, a success, or neither. */
export function useWorkspaceFeedback() {
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const showFeedback = useCallback((error: string | null, success: string | null): void => {
    setFeedbackError(error);
    setFeedbackSuccess(success);
  }, []);
  return { feedbackError, feedbackSuccess, setFeedbackError, setFeedbackSuccess, showFeedback };
}
