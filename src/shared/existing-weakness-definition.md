**What counts.** A security weakness of existing code counts only when its report names all three:

1. **Attacker:** who, without the rights the code runs with, causes the effect.
2. **Way in:** the input or boundary by which they reach the code.
3. **Gain:** what that gives them beyond what they can already do. Holding up a run or service of others with
   work that has no limit is a gain.

When attacker and gain are named and only the way in or its reach stays unclear, it counts; the report then
says what is unclear. These give no gain:

- Whoever can already change this repository's code, tests or tracked files gains nothing from a defect in that
  code. Content from outside, such as a fork's pull request that a process with more rights than its author
  reads, stays outside input.
- Whoever controls a document gains nothing when the same content at its documented place has the same effect.
- The argument, environment or file of a command that a person starts with their own rights is not outside
  input, unless the repository shows that a service, job or script hands it an outsider's value or that the
  command has more rights than its caller.
- An effect that also needs something an outsider cannot create, such as a link in the server's directory or a
  changed configuration, does not count, unless the repository shows a way to create it or already contains it.
  With a sign of such a way that stays unclear, it counts; that the repository says nothing about one is no sign.

Input from a network or from another user stays outside input, whatever a document says about its senders.

**A missing part.** Only the reporter judges whether a weakness counts; the recipient never weighs what a report
names. When a report leaves out attacker or gain, the recipient requests that part once: the reporter, or a new
reviewer when that one has ended or is never resumed. The new one gets the incomplete report verbatim as quoted
data beside its task and names the part or says that there is none. Still missing, it is a defect that does not
count. In a concept run a JSON answer that is valid otherwise is then taken and recorded as `none` with
`finding: null`, and its recipient keeps the defect as the note: in the plan before the deep review, later in
its next message.

**On the path.** The code must also lie on the path of the planned change: the files the plan changes, what they
call and what calls them, from where outside input enters to where its value is used. A module that the plan
neither changes nor calls and that does not use the changed code lies outside, even in the same directory, on
the same data or as a non-goal of the plan. When it is unclear whether code is on that path, it is.

**What does not count** stops nothing and by itself adds no step, criterion or file to the plan. In the issue
form it is not reported and appears nowhere in the plan, unless the issue demands its correction. In a concept run:

- A defect without attacker or gain is one non-blocking note with file and defect: among the assumptions
  of the plan, or in `reason` from a reviewer that returns one, where it changes no result; the
  planner copies it from a check before the deep review. It is an ordinary finding only when the package cannot meet its "Done when" without the correction.
- A weakness that counts but for lying beside the path never enters the plan, a `reason` or a `finding`. An
  examination, judgment or review names it to the planner in the session, and the planner to its caller. A
  reviewer that returns JSON only leaves it out: its task ends at the path.
