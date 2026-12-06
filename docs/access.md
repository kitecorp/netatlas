# Access: who may do what in a cluster

The Access page shows who may do what in one cluster, as its Roles and bindings say. netatlas reads the cluster's Roles, ClusterRoles, RoleBindings and ClusterRoleBindings and checks them against Krane's risk rules. For each rule that matches, the page lists the subjects, the roles and the namespaces involved, and the workloads that run as each service account. It changes nothing in a cluster and starts no scan.

netatlas evaluates Krane's rules in its own code. It installs no Krane and no database. The rules are Krane's work, carried under the Apache License 2.0: [Credit](#credit) says whose and where the file is.

The page says what the Roles and bindings grant. It never says what a subject may do, because RBAC is one authorizer among several: [What netatlas cannot know](#what-netatlas-cannot-know) lists what it does not see.

![The Access page of atlas-b on its Findings tab: the filters, then a block for each rule that matched, with its grade, title and advice, the subjects, roles and namespaces it names, and the workloads that run as each service account](screenshots/access.png)

## What the page reads

Choose Access in the views column, under Security, after Alerts. The address of one cluster's page is `/access/<cluster>`. With All clusters chosen, `/access` says `Choose a cluster to see its Roles and bindings.` A cluster that netatlas cannot read shows why, as the other pages do ([A cluster netatlas cannot reach](clusters.md#a-cluster-netatlas-cannot-reach)).

The page is headed `Access`. Under it a line says `Who may do what in <cluster>: its Roles and bindings, checked against Krane's risk rules.` Under that come the five tabs.

netatlas watches the four kinds as it watches the others, and keeps of each object only what the rules read:

- Of a Role or a ClusterRole: its kind, namespace, name and rules, and whether Kubernetes or a cloud provider made it ([Default roles](#default-roles)). Its labels, annotations and aggregation rule are dropped.
- Of a RoleBinding or a ClusterRoleBinding: its kind, namespace and name, the role it names, and its subjects.

netatlas keeps at most 1,000 rules of a role, 1,000 entries in each list of a rule, and 1,000 subjects of a binding. An object with more is kept in part, and the page says so wherever that can change what it shows ([Bounds](#bounds)). It cuts a name at 253 characters and ends it with `…`. It shows each direction-control character in a name, the marks that make a text read right to left or back, as the replacement character U+FFFD (`�`).

A name of a subject or a role, and every text of Krane's file, is shown as text only: never as markup, and never as a link made from the text, whatever it holds. A User named `<b>x</b>` is shown as those characters.

netatlas evaluates every rule once for each snapshot, when a page first asks for it, and keeps the result until the cluster changes. A snapshot comes 250 milliseconds after the first change of a burst, so a rollout's many changes make one. The rules are evaluated again then, for the page that asks next.

## The tabs

The tabs are a list named `What Access shows`: Overview, Findings, Tree, Reach and Rules. Their addresses are `/access/<cluster>`, `/access/<cluster>/findings`, `/access/<cluster>/tree`, `/access/<cluster>/reach` and `/access/<cluster>/rules`. None of them needs a script, and every choice is in the address, so a link keeps it.

With scripts, a choice in Reach's list, a step of Reach and a press on a line of the Tree change the page in place. No page loads, the page keeps its scroll position, and the focus stays on the control you used. A line on the page says what the change shows, and a screen reader announces it. Without scripts the form sends the same address as before, and the page opens at that answer: the read-back of the Tree, or the drawing of Reach.

### Overview

Four cards count the rules by their grade: `danger`, `warning`, `info` and `passed`, each with its count and the word `rules` under it ([The grades](#the-grades) says what each means). A rule that was not evaluated, a rule that is off, and a rule that cannot tell are on no card. Under the cards:

- `These are what the Roles and bindings grant. RBAC only adds rights, and it is not the only authorizer: what another authorizer, an admission webhook or a cloud's own access system allows or refuses is not read here.`
- `<n> rules were not evaluated: the Rules tab says why.`, or `1 rule was not evaluated: ...`, where there is one.
- `<n> rules that matched nothing cannot tell: netatlas kept only part of <objects>.`, where a rule cannot tell.
- `netatlas kept only part of <objects>: a rule that matched may list less than there is.`, whenever netatlas kept an object in part. `<objects>` names the objects, for example `Role shop / huge`, the first 20 joined by commas and then `and <n> more` when there are more ([Bounds](#bounds)).
- `The allow list hides every row of <n> rules counted as passed: the Rules tab says which.`, or `1 rule`, where at least one rule counted as passed had every row hidden by the allow list ([The allow list](#the-allow-list)).

`Subjects with the most danger rules` lists up to ten subjects, the ones that the most danger rules name, each with how many: `ServiceAccount legacy / client`, `2 danger`. With none, it says `No subject is named by a danger rule.` A link `Rules from Krane, Apache License 2.0.` opens Krane's repository ([Credit](#credit)).

### Findings

The Findings tab lists each rule that matched, as a block. The blocks are in the order danger, warning, info. Within a grade the rule with the most rows comes first, then the rules by id. A rule that matched nothing is not here: it is on the Rules tab.

The filters are in the address (`grade`, `ns`, `kind` and `q`). With scripts each choice applies at once, and without them a `Filter` button sends them. Enter in the search sends them either way.

- Grade: `Grade: any`, `danger`, `warning` or `info`.
- Namespaces: the namespaces that at least one row names. A row granted in a chosen namespace is kept, and so is a row granted in every namespace, because what is granted everywhere is granted there too. A role nothing binds has no namespace and is kept only while none is chosen.
- Subject kind: `Subject kind: any`, `ServiceAccount`, `User` or `Group`. A role nothing binds has no subject, so a choice here leaves it out.
- Search: a part of the subject's name, the roles, the rule's id or its title, in any case. The empty field shows `subject, role or rule`.

After a filter changes, and once the filters have not changed for a second, a screen reader hears how many findings are left, for example `12 findings match these filters.` The count is every row the filters leave, including the rows a block names and does not list, so it never reads `or more`: with 212 rows left while a block lists 200 and names 12 more, it hears `212 findings match these filters.` It hears nothing when the page opens or refreshes by itself.

A block is headed by the rule's title, with its id beside it, and shows its grade and Krane's advice text. Under them come the counts a rule gives (`Namespace shop: 5 subjects.` or `Every namespace: 7 subjects.`, for the rule that counts the subjects of a namespace) and a table named `Subjects of <id>`. It has a row for each subject and the roles it holds for that rule, with these columns:

| Column | What it shows |
|---|---|
| Subject | The kind and the name, for example `ServiceAccount shop / deployer`, with the notes under it. For a role that matched with no binding naming it, `nothing binds it`. |
| Role | The roles, for example `ClusterRole wide-admin`, or `Role shop / deployer, ClusterRole view`. |
| Namespaces | Where the roles grant: `every namespace`, the namespace names, or `none` for a role nothing binds. Under it, `only <names>` where the rule that matched names resources, for example `only db-password`. A rule with five names or fewer shows them all. With more, the page shows the first five as written, then `and <n> more`: `only a, b, c, d, e and 995 more`. A role with such a rule still matches: resource names do not narrow a match, and the page shows them. |

The notes under a subject depend on its kind:

- Any group other than the five below: `A group's members are kept by your identity provider, which netatlas does not read.` The sentence is not exact for a group that Kubernetes or kubeadm fills, such as `system:nodes`.
- Four groups say who their members are, and give a count of workloads, never a list: `system:serviceaccounts` (`Every service account is a member: 12 workloads run as one.`), `system:serviceaccounts:<namespace>` (`Every service account of shop is a member: 5 workloads run as one.`), `system:authenticated` (`Every signed-in user and every service account is a member: 12 workloads run as a service account.`) and `system:unauthenticated` (`Every request that carries no credentials is a member.`). While netatlas has not read the cluster's pods, the count is left out of the sentence and never shown as `0`.
- `system:masters`: `Kubernetes grants this group every right, whatever its bindings say.`

A ServiceAccount's row also lists `Workloads that run as it`, each a link to the workload's Access tab with its marks: `open` ([Open workloads](open-workloads.md)), `exposed` where a way in leads to it ([Exposure](exposure.md)), and `vulnerable` where it has a critical or high vulnerability. Where none runs as it, the row says `No workload runs as it now.` A line says what Kubescape's RBAC record of the account says, where netatlas read it: `Kubescape's RBAC record of shop / deployer: failed C-0015, C-0034.`, or `no failed control` in place of the list. It names control ids only, because Kubescape's RBAC records carry no control names ([Other resources](findings.md#other-resources)).

Kubernetes gives a service account the user name `system:serviceaccount:<namespace>:<name>`, so a binding that names that User grants the account. netatlas treats such a User as that account wherever it matches accounts to rows: the workloads a row lists under a subject, a workload's Access tab, `The subjects and roles nothing binds`, and a Reach start on the account. The row keeps the subject as written, `User system:serviceaccount:shop:ci`, and the allow list compares the name as written, as Krane does.

A block shows at most 200 rows, then says `and <n> more rows. Search or the filters narrow them.` Where the allow list left rows out, it says `The allow list hides <n> rows of this rule.` ([The allow list](#the-allow-list)). A rule that matched only roles that nothing binds says `No subject matches this rule.` above their rows.

When the filters leave no block, the tab says `No finding matches these filters.` When no rule matched at all, it says `No rule of Krane's matches a Role or binding of <cluster>.`

### Tree

The Tree lists, for each namespace, who holds which role and what it grants, as Krane's tree does. A namespace is a list of subjects, each with its roles, each with what the role grants. `every namespace` comes first, then the namespaces by name. Every grant of a defined role is here, the roles Kubernetes made among them.

A line is one rule's resource with its verbs, for example `create, patch deployments (apps)` or `get secrets (core)`, `get /healthz` for a URL, and ` named <names>` where the rule names resources: the first five names as written, then `and <n> more` when there are more than five, for example `named a, b, c, d, e and 995 more`. A line writes a rule's verbs, and its API groups, while they fit in 200 characters: it writes each entry while the joined text with it is at most 200 characters long, always the first, then ` and <n> more`. So `get, list, watch and 997 more secrets (core)` is a rule with three short verbs and 997 long ones, and `get secrets (core, apps and 998 more)` a rule with two short groups and 998 long ones. A rule of ordinary size reads whole. Press a line and the page reads it back as a sentence:

`Namespace shop lets User alice get secrets (core) named db-password, through Role shop / reader.`

For a grant in every namespace it begins `Every namespace lets Group system:masters ...`. A line is a button in one form, so a press works without a script, and the pressed line is marked as pressed for a screen reader. The read-back sits in a line that is on the page before the press, so a screen reader announces each new one. The line is in the address as `line`, at most 200 characters long whatever the rule holds.

The Namespaces filter (`ns`) keeps the lines of the namespaces you choose and the lines of every namespace beside them, as the Findings filter does. It offers the namespaces that hold at least one line.

The Tree shows at most 1,000 lines of a namespace and 5,000 in all, and says what it left out: `netatlas shows 1,000 of the 1,001 lines of shop.` and `netatlas shows the first 5,000 of 5,001 lines. Choose fewer namespaces to see the others.` A namespace that the bound in all cut says the first sentence too, with the number it shows, for example `netatlas shows 600 of the 1,000 lines of shop.` Choosing fewer namespaces brings the lines under the bound in all. It does not lift the bound of one namespace. A cluster whose bindings grant no role that exists says `No binding in <cluster> grants a role that exists.` With namespaces chosen and no line left, it says `No binding grants a role that exists in the chosen namespaces or in every namespace.`

### Reach

Reach shows what a namespace, a subject or a role reaches, in one to three steps. You choose the start in the list `Choose a namespace, subject or role`, whose first choice is `nothing chosen`, and the steps with the buttons in the group `Steps`. The default is three. Without scripts a `Show` button sends the choice, and the step buttons send theirs. With a start chosen, a line above the drawing says what it shows, and a screen reader announces it after each choice, for example `The drawing shows 1 box in step 1, 1 box in step 2 and 1 box in step 3.`

The columns depend on the start:

- A subject: its roles, then what they grant, then where.
- A role: its subjects, then what it grants, then where.
- A namespace: the subjects with a grant there or in every namespace, then their roles, then what they grant.

For example, for `ServiceAccount legacy / client` bound cluster-wide to `wide-admin`, the columns read `ClusterRole wide-admin`, `* * (*)` and `every namespace`. A box for one namespace reads `Namespace <name>`, as the list writes it. A column lists what the one before it leads to. The drawing has no lines between its boxes, because netatlas does not work out which role grants which line in which namespace: every box after the start has the same lead-in on its left, a short horizontal stroke that points into it, and the [Tree](#tree) says it line by line. The region is named `What <start> reaches`. A column shows at most 50 nodes, then `and <n> more`, and a box shows a rule's first five resource names, then `and <n> more`, and its verbs and API groups as the Tree's lines do. Reach makes at most 5,000 lines for one view, in the order of roles and rules the page uses. When it stopped there, the column of lines ends `and at least <n> more`, where `<n>` counts the lines it made beyond the 50 shown, for example `and at least 4,950 more`. When the lines it stopped at only repeat ones it draws, the column ends `and maybe more`. A node that is a namespace, a subject or a role is a link that makes it the start: Tab reaches it and Enter follows it. `Skip the drawing` is the first link, and it moves the focus to the line under the drawing that names the library it uses, and not to the link in that line, which leaves netatlas. The drawing is as large as its boxes need and sits in a box of its own that scrolls both ways, so the page stays as wide as the window: on a phone a swipe across the drawing scrolls it sideways, and a swipe down over it scrolls the page. Nothing in it is dragged or zoomed. The drawing takes no key of its own, so Space and the arrow keys scroll as they do anywhere else on a page. Without scripts the server draws the nodes. The list of choices holds at most 5,000, and says `The list holds the first 5,000 of <n> choices.` when it holds fewer than the cluster has. A start that no binding leads to says `No binding of <cluster> involves <start>.`

With nothing chosen, the tab lists `The subjects and roles nothing binds`: the Roles and ClusterRoles that no binding names, and the service accounts that pods run as and no binding names as a subject. A binding to a group that holds the account does not count as naming it, and a User named `system:serviceaccount:<namespace>:<name>` does. The list shows at most 200 items, then `The list holds the first 200 of <n>.` While netatlas may not read the pods of the cluster, the list holds the roles alone, and a sentence says so: `netatlas may not read the pods of <cluster>, so this list leaves out the service accounts no binding names.` The items of the list are text, not links, because Reach shows what bindings grant and nothing binds these. `Roles Kubernetes or a cloud provider made are left out.` says that the list leaves the default roles out ([Default roles](#default-roles)). With none to list, it says `Every role is bound, and every service account a pod runs as is named by a binding.`

### Rules

The Rules tab lists every rule, in the order of Krane's file and then of your custom rules, in a table named `Rules`:

| Column | What it shows |
|---|---|
| Rule | The rule's id. |
| Grade | The grade of the result ([The grades](#the-grades)). For a rule that was not evaluated or is off, Krane's grade for the rule in a plain pill, not one coloured by the grade, because it is no result. |
| On or off | `on`, or `off`. |
| From | `Krane's file`, `this install's custom rules`, or `Krane's file, changed by this install's custom rules`. |
| Not evaluated | Why netatlas did not evaluate the rule, or nothing. |

The reasons are `PodSecurityPolicy was removed in Kubernetes 1.25.`, `netatlas does not run graph queries or Ruby, so it did not evaluate <id>.`, `Krane's file turns it off.` and `This install's custom rules turn it off.`

## The grades

A rule that matched has the grade Krane gives it: `danger`, `warning` or `info`. A rule that netatlas evaluated and that matched nothing is `passed`. Two more results say less:

- `cannot tell`: the rule matched nothing, and netatlas kept only part of at least one Role or binding, so a match may be in the part it left out. It is never `passed`. The Overview names the objects.
- A rule that was not evaluated has no grade. It is listed as not evaluated, with the reason, on the Rules tab. It is never `passed`.

A rule that matched nothing because the allow list hid every row is `passed`, and the Rules tab says `passed, <n> hidden by the allow list`.

## A workload's Runs as and Access tab

The Workloads list has a column `Runs as` after Pods. It names the service accounts the workload's pods run as, sorted and joined by commas, for example `recommender`. A rollout that changes the account runs as both until the old pods are gone, so it reads `a, b`. The names are read from the pods' specs. A workload's Summary has the card `Runs as` after Pods.

A workload's page has the tab Access, the last one. Its lead is `Runs as ServiceAccount <namespace> / <name>`, with ` and ` between several accounts. Under it are the blocks of Findings, each with only the rows that name one of the workload's accounts or a group one of them belongs to: `system:serviceaccounts`, `system:serviceaccounts:<namespace>` and `system:authenticated`. Where no rule's row names them, the tab says `No rule of Krane's names ServiceAccount <namespace> / <name> or a group it belongs to.` With two or more accounts it says `No rule of Krane's names <a> or <b>, or a group one of them belongs to.`, and with three, `<a>, <b> or <c>, or a group one of them belongs to.`, each account written as `ServiceAccount <namespace> / <name>`. Where this install's allow list holds at least one name, the sentence ends differently: `No rule of Krane's names ServiceAccount <namespace> / <name> or a group it belongs to, apart from what this install's allow list hides.` For two or more accounts it is `No rule of Krane's names <a> or <b>, or a group one of them belongs to, apart from what this install's allow list hides.` That says what the rules found, not that the account may do nothing ([What netatlas cannot know](#what-netatlas-cannot-know)).

Where netatlas may not read one of the four kinds, the Access tab shows the state in [Every state](#every-state) and nothing else, and `Runs as` still shows.

## Every rule

The carried file holds 53 entries. netatlas evaluates 51 of them and lists the other two as not evaluated. 44 are rules about one role (`risky-role` in Krane's file): a rule matches a role when the role grants every resource with every verb the rule lists. The others are written as code in netatlas, each as Krane's file or its query says:

| Rule kind | What it matches |
|---|---|
| Open cluster-wide | A subject bound in every namespace to a role with a rule that grants every verb on every resource, in the core group or in every group. |
| Open in a namespace | The same, bound in one namespace. |
| RBAC management | A subject whose role may create Roles or RoleBindings, with `create` or every verb, in `rbac.authorization.k8s.io` or every group. |
| Non-existing roles | A binding that names a role the cluster does not have. |
| Many roles | A subject that holds at least 4 different roles that Kubernetes or a cloud provider did not make. |
| Many subjects | A namespace in which at least 5 subjects hold a grant, of any role. |
| Anonymous access | A grant to `system:anonymous` or `system:unauthenticated` of a role other than `system:public-info-viewer` and `kubeadm:bootstrap-signer-clusterinfo`. |

The thresholds 4 and 5 are Krane's, and a custom rule can change them ([Custom rules](#custom-rules)).

| Rule | Grade | How netatlas evaluates it |
|---|---|---|
| `example-rule` | danger | Not evaluated: it is a graph query, and Krane's file turns it off. |
| `unauthenticated-subject-access` | danger | In code: anonymous access. |
| `subjects-with-privileged-psp-not-scoped-to-ns` | danger | Not evaluated: PodSecurityPolicy was removed in Kubernetes 1.25. |
| `subjects-with-open-cluster-wide-access` | danger | In code: open cluster-wide. |
| `subjects-with-open-ns-level-access` | warning | In code: open in a namespace. |
| `subjects-with-rbac-management` | warning | In code: RBAC management. |
| `subjects-with-non-existing-roles` | warning | In code: non-existing roles. |
| `subjects-with-many-roles` | info | In code: many roles. |
| `namespaces-with-many-subjects` | info | In code: many subjects. |
| `risky-get-secrets` | warning | role rules |
| `risky-list-secrets` | warning | role rules |
| `risky-impersonate-privileged-groups` | danger | role rules |
| `risky-any-verb-secrets` | danger | role rules |
| `risky-any-verb-pods` | danger | role rules |
| `risky-any-verb-deployments` | danger | role rules |
| `risky-any-verb-daemonsets` | danger | role rules |
| `risky-any-verb-statefulsets` | danger | role rules |
| `risky-any-verb-replicationcontrollers` | danger | role rules |
| `risky-any-verb-replicasets` | danger | role rules |
| `risky-any-verb-cronjobs` | danger | role rules |
| `risky-any-verb-jobs` | danger | role rules |
| `risky-any-verb-roles` | danger | role rules |
| `risky-any-verb-clusterroles` | danger | role rules |
| `risky-any-verb-rolebindings` | danger | role rules |
| `risky-any-verb-clusterrolebindings` | danger | role rules |
| `risky-any-verb-users` | danger | role rules |
| `risky-any-verb-groups` | danger | role rules |
| `risky-any-resource-delete` | danger | role rules |
| `risky-any-resource-deletecollection` | danger | role rules |
| `risky-any-resource-create` | danger | role rules |
| `risky-any-resource-list` | danger | role rules |
| `risky-any-resource-get` | danger | role rules |
| `risky-any-resource-impersonate` | danger | role rules |
| `risky-create-deployments` | warning | role rules |
| `risky-update-deployments` | warning | role rules |
| `risky-create-daemonsets` | warning | role rules |
| `risky-update-daemonsets` | warning | role rules |
| `risky-create-statefulsets` | warning | role rules |
| `risky-update-statefulsets` | warning | role rules |
| `risky-create-replicationcontrollers` | warning | role rules |
| `risky-update-replicationcontrollers` | warning | role rules |
| `risky-create-replicasets` | warning | role rules |
| `risky-update-replicasets` | warning | role rules |
| `risky-create-jobs` | warning | role rules |
| `risky-update-jobs` | warning | role rules |
| `risky-create-cronjobs` | warning | role rules |
| `risky-update-cronjobs` | warning | role rules |
| `risky-create-rolebinding-role` | warning | role rules |
| `risky-create-rolebinding-clusterrole` | warning | role rules |
| `risky-create-clusterrolebinding` | warning | role rules |
| `risky-exec-pods` | danger | role rules |
| `risky-attach-pods` | danger | role rules |
| `risky-add-rolebinding` | warning | role rules |

A role rule lists match rules. A match rule asks for every resource it lists with every verb it lists, and a role matches only when it grants all of them. A rule's API groups are alternatives, `*` is always accepted beside them, and `''` is the core group. Where a rule has several match rules, one role must grant all of them. A match rule with no resources asks for non-resource URLs with its verbs, for example `/healthz`. The rule matches a role, not a binding: the page lists each subject that holds the role, and a role that nothing binds with `nothing binds it`, because Krane reports such a role too.

## How netatlas reads Krane's rules

netatlas reads each rule as Krane's file writes it. It reads five things differently from Krane's own code, so on one cluster its findings can differ from Krane's. Each has its reason:

- **A wildcard grants as Kubernetes grants it.** Krane compares the text of a role's rule with the text of a match rule, so a role with `verbs: ['*']` does not match a rule about `get` on Secrets. In Kubernetes that role grants `get`. netatlas matches every role Krane matches, and also the roles that grant the same through `*` in their verbs, resources or API groups, or through `*/exec` for `pods/exec`. A role with every verb on every resource must not read as safe. A rule that asks for every resource, or for the `*` group, is met only by a role that grants every resource, or the `*` group.
- **Each binding is read as given.** A RoleBinding gives its role, a ClusterRole too, in its own namespace only. A ClusterRoleBinding gives it in every namespace. A RoleBinding grants no non-resource URL, so the Tree, its read-back and Reach leave a URL out of a namespace's lines. A resource that is not namespaced stays listed through a RoleBinding, because netatlas cannot tell them apart for every kind. Krane's queries join a subject's roles and its namespaces from any of its bindings. So an account bound in every namespace to a role that reads pods, and in `shop` to a role with `*` on `*`, would read as open in every namespace there. netatlas finds only that it is open in `shop`, and the Tree and Reach say `shop`. A binding that names a role the cluster does not have grants nothing: it is listed by `subjects-with-non-existing-roles` and by no other rule.
- **A service account is counted by its namespace and its name.** Krane's query for `subjects-with-many-roles` groups subjects by kind and name, so a `deployer` in `shop` and a `deployer` in `billing` would count as one. They are two accounts, and netatlas counts them so. The allow list still compares a service account by its name alone, as Krane's queries do.
- **A service account named without a namespace in a RoleBinding is in the binding's namespace.** Kubernetes reads it so. Krane keeps it with no namespace. One named with another namespace stays in that one, and is granted in the binding's. A User's or Group's namespace is not read.
- **A counting rule with no threshold is refused when netatlas starts.** A rule that uses the template `multiple-role-subjects` or `multiple-subject-namespaces` and has no `threshold` stops the start, with a sentence that names the rule ([What stops netatlas](#what-stops-netatlas)). A count against nothing has no meaning, and a threshold netatlas guessed would state findings nobody asked for.

Krane's rules also read a role's rules as written. A ClusterRole with an `aggregationRule` has its `rules` filled in by the control plane, so the rules netatlas reads are the aggregated ones.

### Default roles

Krane leaves the roles that Kubernetes or a cloud provider made out of most of its rules, and netatlas does the same, with one difference: where Krane trusts a name or a label on any role, netatlas trusts it on a ClusterRole, and on a Role only in `kube-system` and `kube-public`. A person who may make Roles in an ordinary namespace can give a Role there any name or label, so a Role named `aks-reader` would otherwise be left out of the rules about Secrets and exec, and they would pass. A platform that makes Roles in other namespaces sees them as findings until you hide them with the allow list ([The allow list](#the-allow-list)). A role is one of them when:

- it has the label `kubernetes.io/bootstrapping` with the value `rbac-defaults`, which Kubernetes puts on all its default ClusterRoles and ClusterRoleBindings, or
- it has one of the labels `eks.amazonaws.com/component`, `addonmanager.kubernetes.io/mode` or `kubernetes.azure.com/managedby`, with any value, or
- its name starts with `eks:`, `aws-node`, `gce:`, `system:gcp-`, `system:gke-`, `aks-`, `system:azure-`, `openshift-` or `system:openshift:`.

The 44 role rules, the two rules about open access, RBAC management and many roles leave these roles out. Non-existing roles, many subjects and anonymous access do not, so `view`, a default role, bound to `system:unauthenticated` is found.

## Custom rules and the allow list

Two chart values take Krane's own formats. Both are optional, and both are empty by default ([Values](install.md#values) lists them). Each is a YAML map as text, at most 65,536 bytes, and the easiest way to set one is `--set-file`, on the `helm install` or `helm upgrade` command you use, with `--reset-then-reuse-values` where you upgrade:

```sh
--set-file krane.customRules=custom-rules.yaml --set-file krane.allowList=allow-list.yaml
```

A change to either value restarts the pod, as a change to any setting does.

### Custom rules

`krane.customRules` is Krane's `custom-rules.yaml`: a map with `rules`, and optionally `macros`. netatlas merges it into Krane's file as Krane does. A rule with the id of one in Krane's file changes that rule's fields one by one, and its `custom_params` key by key. A rule with a new id is added after Krane's rules, in your file's order, and needs `id`, `group_title`, `severity` and `info`, and a `template`, or a `query` with its `writer`. The Rules tab says which rules are from your file, and which of Krane's it changed.

A match rule needs `verbs`, and `resources` or non-resource URLs. A rule with a match rule that has neither stops netatlas from starting, with `rule <id>: each of its match_rules must name verbs, and resources or nonResourceURLs`, after the value's name ([What stops netatlas](#what-stops-netatlas)). A rule has these keys and no others: `id`, `group_title`, `severity`, `info`, `query`, `writer`, `disabled`, `threshold`, `macro`, `template`, `match_rules` and `custom_params`. Another key stops netatlas from starting, so a mistyped `disable: true` cannot leave a rule on without a word. The severity is `danger`, `warning` or `info`, with or without the colon Krane's file writes before it. A `custom_params` value may be one name or a list of names.

This file turns one of Krane's rules off, changes the threshold of another, and adds a rule about ConfigMaps:

```yaml
rules:
  - id: risky-get-secrets
    disabled: true
  - id: subjects-with-many-roles
    threshold: 6
  - id: configmap-readers
    group_title: Roles that read ConfigMaps
    severity: info
    info: Review them.
    template: risky-role
    match_rules:
      - apiGroups: ['']
        resources: [configmaps]
        verbs: [get]
```

A rule written as a graph query, with `query` and `writer`, is kept and listed as not evaluated, with the reason on the Rules tab: netatlas runs no graph queries and no Ruby. The one exception is `unauthenticated-subject-access` while its `query` and `writer` are Krane's own, which netatlas evaluates in code. You can still change its `custom_params`, `unauthenticated_subject_names` and `baseline_role_names`.

### The allow list

`krane.allowList` is Krane's `whitelist.yaml`: a map with `rules`, which holds three scopes. `global` applies to every rule, `common` to one rule by its id, and `cluster` to one rule in one cluster, by the cluster's name and then the rule's id. A rule in a cluster uses the three joined. Each scope names lists under `whitelist_role_names`, `whitelist_subject_names` and `whitelist_namespace_names`, and no other name. netatlas compares names exactly. This list hides one role from `risky-get-secrets` in every cluster, and one subject from the rule about RBAC management in `atlas-b` only:

```yaml
rules:
  common:
    risky-get-secrets:
      whitelist_role_names: [allowed-secret-reader]
  cluster:
    atlas-b:
      subjects-with-rbac-management:
        whitelist_subject_names: [deployer]
```

A rule reads one list, and the others hide nothing in it:

| List | Rules that read it | What it hides |
|---|---|---|
| `whitelist_role_names` | The 44 role rules and `unauthenticated-subject-access` | A role, by its name. |
| `whitelist_subject_names` | The two rules about open access, `subjects-with-rbac-management` and `subjects-with-many-roles` | A subject, by its name. A service account is matched by its name alone, in any namespace. |
| `whitelist_namespace_names` | `namespaces-with-many-subjects` | A namespace, by its name. The name `*` hides what is granted in every namespace, and nothing granted in one namespace. |
| none | `subjects-with-non-existing-roles` | Nothing. The rule reads no list. |

A block that has rows hidden says `The allow list hides <n> rows of this rule.` A rule whose rows are all hidden is `passed`, and the Rules tab says how many the list hid.

### What stops netatlas

The chart refuses a value that is not text, is longer than 65,536 bytes, or is not a YAML map, with a sentence that names it, for example `krane.customRules must be at most 65536 bytes`. netatlas checks the rest when it starts, and stops with `netatlas cannot read its settings (<file>): <reason>.` The reason names the value and holds no text of it, apart from the id of a rule or the name of a key, because the text may hold the name of a subject. For a YAML error it holds the parser's error code and its position. The reasons include:

| The reason says | Why |
|---|---|
| `krane.customRules is not YAML: BAD_INDENT at line 3, column 12` | A syntax error. The reason gives the parser's code and where the error is. The same for `krane.allowList`. |
| `krane.customRules is not YAML: the parser stopped with no error code, which it does for too many aliases` | Too many aliases of one anchor, which is the parser's limit. The parser gives no code, and netatlas does not use its message. The same for `krane.allowList`. |
| `krane.customRules is longer than 65536 bytes` | The same for `krane.allowList`. |
| `krane.customRules holds more than 1000 rules` | |
| `krane.allowList holds more than 10000 names` | All three scopes counted. |
| `krane.customRules rule no-title has no group_title` | A new rule lacks a required text. |
| `krane.customRules rule risky-get-secrets has the key disable, which a rule does not have` | A key that a rule does not have. |
| `krane.customRules rule many-roles uses the template multiple-role-subjects and has no threshold` | A counting rule with no threshold. |
| `krane.customRules rule m1: each of its match_rules must name verbs, and resources or nonResourceURLs` | A match rule that lacks verbs, or lacks both resources and non-resource URLs. |
| `krane.allowList must be a map with rules, as Krane's whitelist.yaml is` | The file is not a map with `rules`. |
| `krane.allowList rules.global names whitelist_user_names, which no rule reads: whitelist_role_names, whitelist_subject_names or whitelist_namespace_names` | A list no rule reads. |

netatlas also reads Krane's carried file at start, and says `netatlas cannot read Krane's rules (<path>): <reason>.` where it cannot.

## Every state

| The page says | What it means |
|---|---|
| `Choose a cluster to see its Roles and bindings.` | All clusters is chosen. |
| `Cannot read <Kind>: netatlas's role does not allow it. Access lists nothing without all four.` | The API server refused one of the four kinds: ClusterRoleBindings, ClusterRoles, RoleBindings or Roles. There is one line for each refused kind. The page lists nothing and shows no tab. |
| `netatlas 0.13.0 reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings. A role set up by an earlier release does not grant them:` | Follows the lines above, with the commands that grant the access again ([Grant the access again](findings.md#grant-the-access-again)). A cluster added on the page asks you to set it up again ([Set it up again](clusters.md#set-it-up-again)), and a line to upgrade an access release, if one is there. |
| `No finding matches these filters.` | The filters leave out every block. |
| `No rule of Krane's matches a Role or binding of <cluster>.` | No rule matched. The Rules tab lists them all. |
| `No subject matches this rule.` | Above the rows of a rule that matched only roles that nothing binds. |
| `No binding in <cluster> grants a role that exists.` | On the Tree. |
| `No binding grants a role that exists in the chosen namespaces or in every namespace.` | On the Tree, with namespaces chosen that hold no line. |
| `No binding of <cluster> involves <start>.` | On Reach, for a start that no binding leads to. |
| `No rule of Krane's names ServiceAccount <namespace> / <name> or a group it belongs to.` | On a workload's Access tab, for one account. With an allow list that holds a name, it ends `, apart from what this install's allow list hides.` |
| `No rule of Krane's names <a> or <b>, or a group one of them belongs to.` | The same for two or more accounts, with the same ending where the allow list holds a name. |
| `netatlas kept only part of <objects>: this page may show less than there is.` | On Findings, the Tree, Reach, Rules and a workload's Access tab, whenever netatlas kept an object in part. The Overview says it in its own two lines. |
| `netatlas may not read the pods of <cluster>, so this list leaves out the service accounts no binding names.` | On Reach, with the list of what nothing binds, while the pods are refused. |

A cluster that netatlas has not read yet, or cannot reach, shows what the other pages show. The Workloads list's `Runs as` column does not need the four kinds, so it shows while Access is refused.

## What netatlas cannot know

netatlas states what it read. It does not state as certain what it did not:

- **What a subject may do.** The page says what the Roles and bindings grant. RBAC only adds rights, and it is not the only authorizer: the API server may also ask another authorizer, an admission webhook may refuse a request that RBAC allows, and a cloud's own access system, such as an EKS access policy, grants rights that no Role holds. None of these is read here, so no sentence of the page says a subject can do something.
- **Who is in a group.** A binding names a group, and the identity provider decides who is in it. netatlas does not read it. The page says so under each group Kubernetes does not make. `system:masters` is a case of its own: Kubernetes grants that group every right, and Kubernetes's documentation says it bypasses the limits that RBAC or a webhook authorizer set, so no binding says what that group may do.
- **Rules it did not evaluate.** PodSecurityPolicy rules, and rules written as graph queries, are listed as not evaluated. They are never `passed`.
- **Whether a pod mounts its account's token.** netatlas does not read it. The page says which workloads run as an account, not whether they can use it.
- **What is left out of an object it kept in part.** A rule that matched nothing then says `cannot tell`. A rule that matched may list less than there is.

### Bounds

| What | The bound |
|---|---|
| A Role | 1,000 rules, and 1,000 entries in each list of a rule. |
| A binding | 1,000 subjects. |
| A name or text | 253 characters. |
| A block on Findings | 200 rows. |
| Subjects most named, on the Overview | 10. |
| The Tree | 1,000 lines of a namespace, and 5,000 in all. |
| A column of Reach | 50 nodes. |
| The choices of Reach | 5,000. |
| The resource names of a rule, on a line, a row or a box | 5 names, then `and <n> more`. |
| The verbs, and the API groups, of a rule on a line or in a box | As many entries as fit in 200 characters, at least the first, then `and <n> more`. |
| The lines Reach makes for one view | 5,000. The column then ends `and at least <n> more`, or `and maybe more`. |
| The objects named in a sentence about what was kept in part | 20, then `and <n> more`. |
| What nothing binds, on Reach | 200 items. |

An object kept in part is named on every page of Access. The Overview says `netatlas kept only part of <objects>: a rule that matched may list less than there is.` Findings, the Tree, Reach, Rules and a workload's Access tab say `netatlas kept only part of <objects>: this page may show less than there is.` Every other bound says what it left out, except the Overview's list of ten subjects.

netatlas bounds the number of subjects in a binding, not the number of Roles and bindings it reads, and a person with rights in one namespace can make many there. A ResourceQuota on `count/roles.rbac.authorization.k8s.io` and `count/rolebindings.rbac.authorization.k8s.io` is the cluster's own limit on how many a namespace makes.

## The role

The reader role gains `get`, `list` and `watch` on `roles`, `clusterroles`, `rolebindings` and `clusterrolebindings` in `rbac.authorization.k8s.io`, and no verb that writes. One rules file grants them in every mode: the chart's ClusterRole where netatlas runs, access mode's `netatlas-reader`, and the role a setup from a pasted kubeconfig makes ([The role](traffic.md#the-role) lists all of netatlas's role). The role still grants nothing on Secrets, and nothing that lets an account escalate or bind a role.

These objects hold no secret. They name users and groups, and a name can say who has which access. The page shows each name to whoever signs in, with every cluster's Roles and bindings, so decide who signs in with that in mind ([Who can reach netatlas](install.md#who-can-reach-netatlas)). Findings also joins a risky account to the workloads that run as it and are open, exposed or vulnerable, which is more than Kubernetes's own `view` role shows: `view` does not allow viewing roles or role bindings. netatlas never writes the name of a subject or a role, or the text of a rule, to its own log, an error reason or a URL other than the page's own address.

A cluster that netatlas reads with a role of your own making needs the four kinds added to that role by hand. A cluster read with a token or as the pod's AWS role gets them when its access release is upgraded ([Upgrading from 0.12](../charts/netatlas/README.md#upgrading-from-012)).

## Credit

Krane's risk rules are another project's work. [Krane](https://github.com/appvia/krane) is made by Appvia Ltd and published under the Apache License 2.0. Its README gives the copyright line `Copyright (c) 2019-2020 Appvia Ltd`, with a link on the company's name.

netatlas carries Krane's rule file as `third-party/krane/rules.yaml`. It is Krane's `config/rules.yaml` at the commit `a81ccdbd34f63efddc0cf79e24d86c1a44e3d1fe`. A note at its top gives the copyright line, says where the licence is, and says what netatlas changed: nothing but the note. Every line after it is Krane's, byte for byte. The licence the note names is netatlas's own [LICENSE](../LICENSE) at the root of the repository, the Apache License 2.0, and the image carries that file with Krane's rules. The text is also at [apache.org](https://www.apache.org/licenses/LICENSE-2.0). The Overview and the Rules tab link to Krane with the words `Rules from Krane, Apache License 2.0.`

netatlas runs the rules in its own code, as this page says, and installs no Krane. A difference between what Krane reports and what netatlas reports is netatlas's, not Krane's.
