# EKS

netatlas reads an EKS cluster as the AWS role its pod runs as. It signs the same token `aws eks get-token` makes with that role, so it needs no Kubernetes token for EKS clusters. This page sets up the role, the access in each cluster, and the cluster's entry. To add an EKS cluster on the page instead, paste its kubeconfig and a token from `aws eks get-token` ([Add a cluster on the page](clusters.md#add-a-cluster-on-the-page)).

## The pod's AWS role

Give the pod an IAM role in one of two ways:

- IAM roles for service accounts: annotate the chart's ServiceAccount with the role.

  ```yaml
  serviceAccount:
    annotations:
      eks.amazonaws.com/role-arn: arn:aws:iam::111122223333:role/netatlas
  ```

- EKS Pod Identity: create a Pod Identity association for the ServiceAccount `netatlas` in the namespace netatlas runs in.

The role needs no AWS permission of its own: EKS trusts the token because the role signed it, and each cluster's access entry decides what the role may read. netatlas signs a new token every 10 minutes and uses it until then, as EKS accepts one for 15 minutes.

## Access in each cluster

Each cluster gives the role an access entry of type `STANDARD` that maps it to the Kubernetes group `netatlas.dev:netatlas`, with no access policy, and netatlas's chart in access mode, installed in that cluster, binds the group to its ClusterRole `netatlas-reader`, and with `access.writer` to `netatlas-writer` too, so a netatlas in mode writer applies NetworkPolicies there through the same role. The cluster uses no token, so the release's Role `netatlas-renew` goes unused. Leave out `--set access.writer=true` for a netatlas in mode viewer:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true
```

Whoever may call `eks:CreateAccessEntry` or `eks:UpdateAccessEntry` on the cluster can map any IAM identity to the group `netatlas.dev:netatlas`, and that identity then reads what netatlas reads: hold those rights to other groups with the condition key `eks:kubernetesGroups`. To run Kubescape in such a cluster too, add `--set kubescape-operator.enabled=true` to the command ([Kubescape](kubescape.md)). [Access mode](access-mode.md) says what the release installs, and how to upgrade and uninstall it.

No EKS access policy fits: `AmazonEKSViewPolicy` cannot read Istio's AuthorizationPolicies, and `AmazonEKSAdminViewPolicy` can read Secrets, which netatlas must not read. The ClusterRole grants get, list and watch on what netatlas watches, Roles, ClusterRoles, RoleBindings and ClusterRoleBindings among it ([Access](access.md#the-role)), and, on Kubescape's results, the connections it saw and the NetworkPolicies it suggests, which netatlas lists and reads but never watches, only the verbs it uses: list on the two kinds of summaries, get and list on the images' lists of vulnerabilities and on the container profiles, and get on the full configuration scans and on the generated network policies. It grants nothing else ([The role](traffic.md#the-role)).

The chart's access mode holds the role, so a later version's rules come with `helm upgrade` ([Grant the access again](findings.md#grant-the-access-again)). A cluster that the Terraform example of 0.3.1 or earlier set up follows [A cluster set up with an earlier example](#a-cluster-set-up-with-an-earlier-example).

## The Terraform example

[examples/terraform/eks-access](../examples/terraform/eks-access) creates the access entry in one cluster. It takes two inputs:

- `cluster_name`: the EKS cluster netatlas reads, for example `prod-eu-1`.
- `netatlas_role_arn`: the IAM role netatlas's pod runs as, for example `arn:aws:iam::111122223333:role/netatlas`.

The AWS provider takes its region and credentials from the environment, as the AWS CLI does, so the example acts in whatever account and region its environment points to, on the cluster of that name there: check both before you apply it. Apply it once per cluster, with an identity that may create access entries there. Access entries work across accounts, so netatlas can read clusters in other accounts than its own.

Use the example at the tag of the netatlas version you run, because the example of 0.3.1 or earlier also makes a ClusterRole `netatlas-reader`, which the chart's access mode cannot install over. Clone it into a folder named after the cluster:

```sh
git clone --branch v0.15.0 --depth 1 https://github.com/kitecorp/netatlas.git netatlas-prod-eu-1
cd netatlas-prod-eu-1/examples/terraform/eks-access
terraform init
terraform apply -var 'cluster_name=prod-eu-1' -var 'netatlas_role_arn=arn:aws:iam::111122223333:role/netatlas'
```

Terraform keeps what it created in a state file in that folder, so keep the checkout: a later version of the example is applied by checking its tag out in it, as the next section does. Use one checkout per cluster: each holds that cluster's state. Applied in one checkout with another `cluster_name`, Terraform would replace the first cluster's access entry with one in the second cluster, and netatlas could no longer read the first.

## A cluster set up with an earlier example

The Terraform example of 0.3.1 or earlier made, besides the access entry, a ClusterRole `netatlas-reader` and a ClusterRoleBinding of it for another group than `netatlas.dev:netatlas`. The chart's access mode cannot install over that ClusterRole, so a cluster that example set up changes in this order:

1. With that cluster's checkout, still at its old tag, remove the whole example, the access entry, the ClusterRole and the binding, with the inputs you gave it:

   ```sh
   terraform destroy -var 'cluster_name=prod-eu-1' -var 'netatlas_role_arn=arn:aws:iam::111122223333:role/netatlas'
   ```

   Then install access mode with the command of [Access in each cluster](#access-in-each-cluster). Then check this version's tag out there and apply it, with the same inputs:

   ```sh
   git fetch https://github.com/kitecorp/netatlas.git tag v0.15.0 && git checkout v0.15.0 && terraform init && terraform apply -var 'cluster_name=prod-eu-1' -var 'netatlas_role_arn=arn:aws:iam::111122223333:role/netatlas'
   ```

2. Without that checkout, delete the access entry, and with kubectl the ClusterRoleBinding and the ClusterRole. The second command lists the bindings with the role each binds: delete the one whose role is `ClusterRole/netatlas-reader`:

   ```sh
   aws eks delete-access-entry --cluster-name prod-eu-1 --principal-arn arn:aws:iam::111122223333:role/netatlas
   kubectl --context <cluster-to-read> get clusterrolebinding
   kubectl --context <cluster-to-read> delete clusterrolebinding <binding>
   kubectl --context <cluster-to-read> delete clusterrole netatlas-reader
   ```

   Then follow this page from its start.

3. netatlas cannot read the cluster from the first command until the apply has taken effect. A kind it was refused in that time stays refused until netatlas reads the cluster again from the start, so if it still says it cannot read a kind there after the apply, restart its pod:

   ```sh
   kubectl --context <netatlas-cluster> --namespace netatlas rollout restart deployment/netatlas
   ```

## The cluster's entry

An EKS cluster's entry in `clusters` ([Clusters](clusters.md) lists every field) names its API server and CA, which `aws eks describe-cluster` prints:

```sh
aws eks describe-cluster --name <cluster> --region <region> --query cluster.endpoint --output text
aws eks describe-cluster --name <cluster> --region <region> --query cluster.certificateAuthority.data --output text
```

The first is the entry's `server`, and the second its `caData`:

```yaml
clusters:
  - name: prod-eu-1
    server: https://ABCDEF0123456789.gr7.eu-west-1.eks.amazonaws.com
    caData: LS0tLS1CRUdJTi...
    login:
      type: eks
      clusterName: prod-eu-1
      region: eu-west-1
```
