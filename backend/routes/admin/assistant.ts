import express from "express";
import { handle } from "../../lib/handle";
import { listQuestions, poserQuestion } from "../../lib/questions";
import { actorOf, parseText } from "../../lib/ventes-input";
import { CreanceError } from "@/lib/creances";
import { QUESTION_MAX } from "@/lib/questions-regles";

// Questions of the Assistant page, for administrators (lib/admin-policy.ts).

const router = express.Router();

router.get("/api/admin/assistant/questions", handle((_req, session) => listQuestions(actorOf(session))));

router.post("/api/admin/assistant/questions", handle(async (req, session, res) => {
  const question = parseText(req.body?.question, QUESTION_MAX);
  if (!question || question.length < 5) throw new CreanceError("Écrivez votre question.");
  res.locals.journal = { cible: question };
  return { id: await poserQuestion(question, actorOf(session)) };
}));

export default router;
