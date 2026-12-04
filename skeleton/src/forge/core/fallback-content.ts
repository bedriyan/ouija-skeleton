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

const TRUE_FALSE: readonly { text: string; answer: boolean; hint: string }[] = [
  { text: "A cat can purr when it is happy.", answer: true, hint: "Listen for a soft rumble." },
  { text: "The sun rises in the west.", answer: false, hint: "Think of the morning." },
  { text: "A week has seven days.", answer: true, hint: "Count from Monday to Sunday." },
  { text: "Fish live in trees.", answer: false, hint: "Where do fish swim?" },
  { text: "Bees make honey.", answer: true, hint: "It is sweet and golden." },
  { text: "Snow is hot.", answer: false, hint: "Think of building a snowman." },
];

/** A safe, generic true/false statement. */
export function getFallbackTrueFalse(index: number): QuestionCandidate {
  const q = TRUE_FALSE[((index % TRUE_FALSE.length) + TRUE_FALSE.length) % TRUE_FALSE.length] as (typeof TRUE_FALSE)[number];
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
