# Read access for netatlas to one EKS cluster, given to the IAM role netatlas runs as.
#
# The access entry maps netatlas's role to the Kubernetes group netatlas.dev:netatlas, with no access policy, because
# EKS's access policies do not fit: AmazonEKSViewPolicy cannot read Istio's AuthorizationPolicies, and
# AmazonEKSAdminViewPolicy can read Secrets. netatlas's chart in reader mode, installed in the same cluster, binds that
# group to its ClusterRole netatlas-reader. Until the chart is there, the role may read nothing.
#
# The AWS provider takes its region and credentials from the environment, as the AWS CLI does. The identity that
# applies this needs only the right to create access entries in the cluster, and no Kubernetes right.
#
# Apply it from a checkout of the tag of the netatlas version you run (docs/eks.md gives the commands): the example of
# 0.3.1 or earlier also makes its own ClusterRole netatlas-reader, which the chart cannot install over. Terraform keeps
# its state in this folder, so each cluster gets its own checkout, and a later version is applied by checking its tag
# out in that cluster's checkout.

provider "aws" {}

locals {
  # The group reader mode binds (charts/netatlas/templates/reader-access.yaml). Another name would leave the role mapped
  # to a group nothing is bound to, so netatlas would read nothing.
  group = "netatlas.dev:netatlas"
}

resource "aws_eks_access_entry" "netatlas" {
  cluster_name      = var.cluster_name
  principal_arn     = var.netatlas_role_arn
  type              = "STANDARD"
  kubernetes_groups = [local.group]
}
