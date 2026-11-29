const { execFileSync } = require('child_process');

function run(cmd, args) {
  console.log('Running:', cmd, args.join(' '));
  const res = execFileSync(cmd, args, { encoding: 'utf8' });
  if (res) console.log(res);
}

try {
  run('git', ['add', '-A']);
  const msg = [
    'feat(driver): modern clean UI redesign for driver dashboard and emergency dispatch card',
    '',
    '- Redesigned driver cockpit status card with pilot identity, ambulance unit badge, and sleek online toggle',
    "- Upgraded telemetry HUD into 4 high-contrast metric cards (Today's Trips, Earnings, Rating, Response Speed)",
    '- Rebuilt incoming emergency dispatch alert with animated strobe ribbon, fare indicator, and clean connected route timeline',
    '- Added direct patient phone action pill and high-visibility accept/decline action buttons',
    '- Polished radar scanning and offline standby states with high-contrast emergency UI'
  ].join('\n');

  run('git', ['commit', '--author=Tanvir Ahmed Tonmoy <ahmed241-35-275@diu.edu.bd>', '-m', msg]);
  run('git', ['push', 'origin', 'main']);

  run('git', ['checkout', 'dev-v1.0']);
  run('git', ['merge', 'main', '-m', 'Merge branch main into dev-v1.0']);
  run('git', ['push', 'origin', 'dev-v1.0']);

  run('git', ['checkout', 'tonmoy']);
  run('git', ['merge', 'main', '-m', 'Merge branch main into tonmoy']);
  run('git', ['push', 'origin', 'tonmoy']);

  run('git', ['checkout', 'main']);
  console.log('SUCCESS: All commits and pushes completed cleanly!');
} catch (err) {
  console.error('Error during git workflow:', err.message);
  if (err.stdout) console.log('stdout:', err.stdout);
  if (err.stderr) console.error('stderr:', err.stderr);
  process.exit(1);
}
