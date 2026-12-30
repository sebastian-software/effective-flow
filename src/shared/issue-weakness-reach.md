**Reach for a single issue.** Code the plan calls, extends or stands beside is only code on the path of the
planned change: the files the plan changes, what they call and what calls them, from where outside input
enters to where its value is used. A module that the plan neither changes nor calls and that does not use
the changed code lies outside, even in the same directory, on the same data or as a non-goal of the plan:
a weakness of it does not stop planning, is not reported and appears nowhere in the plan. When it is
unclear whether code is on that path, it is.

**From outside.** A weakness counts only when somebody without the rights the code runs with can cause its
effect. The argument, environment or file of a command that a person starts with their own rights is not
outside input, unless the repository shows that a service, job or script hands it an outsider's value or
that the command has more rights than its caller. An effect that also needs something an outsider cannot
create, such as a link in the server's directory or a changed configuration, does not count either, unless
the repository shows a way to create it or already contains it. With a sign of such a way that stays
unclear, it counts; that the repository says nothing about one is no sign. What does not count is not
reported and appears nowhere in the plan. Input from a network or from another user stays outside input,
whatever a document says about its senders.

**Same weakness.** The issue describes a weakness when it names the same place or entry point and the same
cause, the check the code lacks there, with at least one effect of it. A further effect of that cause counts
as described when the correction the issue asks for, and in a finished plan the acceptance criterion
demands, removes it too; no text of the plan mentions that further effect. Another cause at the same place,
or an effect that this correction leaves open, is another weakness.
