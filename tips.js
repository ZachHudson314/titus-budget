// Verses: Berean Standard Bible (public domain).
const V = {
  tower: ['Luke 14:28', 'Which of you, wishing to build a tower, does not first sit down and count the cost to see if he has the resources to complete it?'],
  little: ['Luke 16:10', 'Whoever is faithful with very little will also be faithful with much, and whoever is dishonest with very little will also be dishonest with much.'],
  steward: ['1 Corinthians 4:2', 'Now it is required of stewards that they be found faithful.'],
  first: ['Proverbs 3:9', 'Honor the LORD with your wealth and with the firstfruits of all your harvest;'],
  cheerful: ['2 Corinthians 9:7', 'Each one should give what he has decided in his heart to give, not out of regret or compulsion. For God loves a cheerful giver.'],
  diligent: ['Proverbs 21:5', 'The plans of the diligent bring plenty, as surely as haste leads to poverty.'],
  flocks: ['Proverbs 27:23', 'Be sure to know the state of your flocks, and pay close attention to your herds;'],
  lender: ['Proverbs 22:7', 'The rich rule over the poor, and the borrower is slave to the lender.'],
  ant: ['Proverbs 6:8', 'it prepares its provisions in summer; it gathers its food at harvest.'],
  content: ['1 Timothy 6:6', 'Of course, godliness with contentment is great gain.'],
  mercies: ['Lamentations 3:23', 'They are new every morning; great is Your faithfulness!'],
  treasure: ['Matthew 6:21', 'For where your treasure is, there your heart will be also.'],
  seek: ['Matthew 6:33', 'But seek first the kingdom of God and His righteousness, and all these things will be added unto you.'],
  gift: ['James 1:17', 'Every good and perfect gift is from above, coming down from the Father of the heavenly lights, with whom there is no change or shifting shadow.'],
  work: ['Colossians 3:23', 'Whatever you do, work at it with your whole being, for the Lord and not for men,'],
  weary: ['Galatians 6:9', 'Let us not grow weary in well-doing, for in due time we will reap a harvest if we do not give up.'],
  titus: ['Titus 3:14', 'And our people must also learn to devote themselves to good works in order to meet the pressing needs of others, so that they will not be unfruitful.'],
  commit: ['Proverbs 16:3', 'Commit your works to the LORD and your plans will be achieved.']
};
// Shown when something in the budget calls for it.
const TIPS = {
  pool: ['Give every dollar a job', 'Money without a job tends to disappear. Assign it now, while you can still choose where it goes.', V.diligent],
  over: ['A category went over', 'It happens. Find what caused it, then spend less elsewhere this month so the total still works.', V.mercies],
  runway: ['Savings are running low', 'At this pace your savings run out within three months. A smaller monthly draw or one more odd job stretches them.', V.ant],
  empty: ['Start the month with a plan', 'Bring in this month’s money, then decide where it goes before you spend any of it.', V.tower]
};
// One of these shows each day.
const DAILY = [
  ['You are managing, not owning', 'What you have is entrusted to you. A budget is one plain way to take that seriously.', V.steward],
  ['Small amounts count', 'Log the $3 purchases too. Small ones are the easiest to forget and they add up.', V.little],
  ['Give first', 'Assign giving before anything else, so it comes from the first of your money and not what is left.', V.first],
  ['Look before you buy', 'Open the category before you pay. Seeing what is left is often enough to decide.', V.flocks],
  ['Wait a day on wants', 'For a want you did not plan, sleep on it. If it still matters tomorrow, find room for it.', V.content],
  ['Put a good month away', 'When odd jobs pay well, save the extra. It covers the month when they do not.', V.ant],
  ['Stay out of debt', 'If a purchase needs borrowed money, treat that as a sign to wait or choose something smaller.', V.lender],
  ['Your spending shows what matters', 'Look at your top three categories. Are they what you would want them to be?', V.treasure],
  ['Decide giving ahead of time', 'Pick the amount in advance. It is easier to give gladly when you already planned to.', V.cheerful],
  ['Keep going', 'Budgets rarely work well in month one. By the third you will know your real numbers.', V.weary],
  ['Leave room to help', 'A little unspoken-for money lets you say yes when someone has a need.', V.titus],
  ['Work is part of it too', 'An hour of work done well can help a budget as much as cutting one more thing.', V.work],
  ['Plan, then trust', 'Make the best plan you can, and hold it with open hands.', V.commit],
  ['First things first', 'A budget works best when it follows your priorities, not the other way around.', V.seek]
];
