begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table assessment_metrics.sources
  drop constraint sources_landing_check,
  add constraint sources_landing_check check (landing in (
    'home', 'assessment', 'sample', 'pricing', 'start', 'guide', 'other',
    '/math-assessment/ontario-grade-5',
    '/math-assessment/us',
    '/resources/math-workbook-placement',
    '/math-gap-checker',
    '/resources/high-school-math-assessment',
    '/our-story',
    '/compare',
    '/rewards',
    '/whats-included',
    '/curriculum',
    '/contact',
    '/privacy',
    '/terms',
    '/resources',
    '/blog',
    '/start/test',
    '/resources/bc-fsa-grade-4-and-7',
    '/resources/bc-grade-1-math-and-reading',
    '/resources/bc-grade-2-math-and-reading',
    '/resources/bc-grade-3-math-and-reading',
    '/resources/bc-grade-4-math-and-reading',
    '/resources/bc-grade-5-math-and-reading',
    '/resources/bc-grade-6-math-and-reading',
    '/resources/bc-grade-7-math-and-reading',
    '/resources/bc-proficiency-scale',
    '/resources/is-kumon-worth-it',
    '/resources/kumon-alternatives',
    '/resources/kumon-cost-bc',
    '/resources/kumon-vs-mathnasium',
    '/resources/tutor-cost-bc',
    '/blog/does-my-child-need-a-tutor',
    '/blog/emerging-in-math-report-card',
    '/blog/is-mathnasium-worth-it',
    '/blog/is-spirit-of-math-worth-it',
    '/blog/mathnasium-cost-bc',
    '/blog/oxford-learning-cost-bc',
    '/blog/sylvan-vs-kumon'
  ));

commit;
