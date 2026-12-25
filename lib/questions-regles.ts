/** Questions asked on the Assistant page: shared by the API and the screen. */
export const QUESTIONS_PAR_JOUR = 30;
export const QUESTION_MAX = 300; // characters

export interface QuestionPosee {
  id:       number;
  date:     string;
  question: string;
  statut:   "en_cours" | "faite" | "echec";
  reponse:  string | null;
  /** Calculations the answer comes from */
  calculs:  string[];
  /** False when the answer holds a number that no calculation gave */
  sur:      boolean;
}
