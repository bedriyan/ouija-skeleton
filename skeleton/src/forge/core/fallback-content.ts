import type { QuestionCandidate } from "./question.js";

type Bank = QuestionCandidate;

const BANK: readonly Bank[] = [
  { text: "Which animal says meow?", options: ["Cat", "Dog", "Cow"], correctIndices: [0], hint: "It purrs when it is happy.", correctReaction: "Yes, a cat! Well done.", wrongReaction: "Not quite, but that is all right. Try the next one." },
  { text: "What color is the sky on a clear day?", options: ["Green", "Blue"], correctIndices: [1], hint: "Think of the sea.", correctReaction: "Blue, exactly!", wrongReaction: "Close. Take a breath and look again." },
  { text: "How many days are in a week?", options: ["Five", "Seven", "Ten"], correctIndices: [1], hint: "Monday to Sunday.", correctReaction: "Seven days. Lovely!", wrongReaction: "No worries. Let us keep going." },
  { text: "Which of these is a fruit?", options: ["Apple", "Chair", "Spoon", "Cloud"], correctIndices: [0], hint: "You can eat it and it grows on trees.", correctReaction: "An apple. Delicious!", wrongReaction: "Nearly. We will try another." },
  { text: "What do bees make?", options: ["Honey", "Bread"], correctIndices: [0], hint: "It is sweet and golden.", correctReaction: "Honey! Sweet work.", wrongReaction: "That is fine. Onward." },
  { text: "Which season comes after winter?", options: ["Autumn", "Spring", "Summer"], correctIndices: [1], hint: "Flowers start to bloom.", correctReaction: "Spring, yes!", wrongReaction: "Gently now. Another one is coming." },
];

// Gentle animal facts: fit most children's games and are true or false beyond doubt.
const TRUE_FALSE: readonly { text: string; answer: boolean; hint: string }[] = [
  { text: "A cat can purr.", answer: true, hint: "Listen for a soft rumble." },
  { text: "Fish live in trees.", answer: false, hint: "Where do fish swim?" },
  { text: "Bees make honey.", answer: true, hint: "It is sweet and golden." },
  { text: "Cows say meow.", answer: false, hint: "Think of a farm sound." },
  { text: "Birds have feathers.", answer: true, hint: "Think of what helps them fly." },
  { text: "Elephants are tiny.", answer: false, hint: "Think of their big ears." },
];

/** A safe, generic true/false statement; `want` picks a true or a false one to keep the game balanced. */
export function getFallbackTrueFalse(index: number, want?: boolean): QuestionCandidate {
  const pool = want === undefined ? TRUE_FALSE : TRUE_FALSE.filter((x) => x.answer === want);
  const q = pool[((index % pool.length) + pool.length) % pool.length] as (typeof TRUE_FALSE)[number];
  return {
    text: q.text,
    options: ["True", "False"],
    correctIndices: [q.answer ? 0 : 1],
    hint: q.hint,
    correctReaction: "Yes, exactly right! Well done.",
    wrongReaction: "Not this time, but that is perfectly fine. On we go.",
  };
}

/** A safe, generic question that fits `maxOptions` answer slots (the correct answer is always kept). */
export function getFallbackQuestion(index: number, maxOptions = 4): QuestionCandidate {
  const q = BANK[((index % BANK.length) + BANK.length) % BANK.length] as Bank;
  const correct = q.correctIndices[0] as number;
  const wrong = q.options.filter((_, i) => i !== correct).slice(0, Math.max(1, maxOptions - 1));
  return { ...q, options: [q.options[correct] as string, ...wrong], correctIndices: [0] };
}
