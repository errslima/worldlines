// Demo worldlines for the front page until the map shows real ones.
// Lines 1 and 2 share a place between t=.36 and t=.52: a meeting.
WorldlineCube(document.getElementById('cube'), [
  [[0, -.7, -.55], [.18, -.7, -.55], [.36, -.05, .1], [.52, -.05, .1], [.68, .65, -.4], [1, .65, -.4]],
  [[0, .7, .6], [.22, .7, .6], [.36, -.05, .1], [.52, -.05, .1], [.7, -.5, .65], [1, -.5, .65]],
  [[0, .2, -.75], [.3, .2, -.75], [.45, .55, .05], [.75, .55, .05], [.88, .1, -.2], [1, .1, -.2]],
]);
