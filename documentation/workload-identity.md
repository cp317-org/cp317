# Backend workload identity

The production Lightsail backend uses an AWS IoT certificate to obtain one-hour
AWS credentials through the SDK's standard `credential_process` interface. The
SDK refreshes expiring credentials. No human session, permanent AWS access key,
or AWS CLI installation is required inside the backend image.

This mechanism was selected after live project checks confirmed that IoT Core
is available and IAM Roles Anywhere is denied by the project's managed service
control policy. It preserves the existing Lightsail deployment. The runtime role
receives only the study-resource stack's scoped S3 policy. The deployment operator
retrieves production secrets; the runtime role cannot read Secrets Manager.

## Bootstrap and release

1. Generate the private key and public CSR on the server, outside all releases.
   Keep `/etc/cp317/aws` owned by backend UID1000, mode0700; keep its
   `private-key.pem` and `certificate.pem` mode0400 or0600. Protect the parent
   `/etc/cp317` directory. Never put the key in a CloudFormation parameter.
2. Validate `infra/backend-identity.yaml` with `scripts/check-infrastructure.sh`.
   Create and review a CloudFormation change set in `us-east-2`, supplying the
   storage stack's `BackendResourcesPolicyArn` and the public CSR. The change set
   creates one role, one fixed `cp317-production` alias, one certificate, one
   narrowly scoped IoT policy and their attachment.
3. Retrieve the public certificate using the stack's `BackendCertificateId` and
   install it as `/etc/cp317/aws/certificate.pem`. Obtain the endpoint with
   `aws iot describe-endpoint --endpoint-type iot:CredentialProvider` in the
   selected Region. Set `AWS_CREDENTIAL_MODE=iot`, `AWS_IOT_CREDENTIAL_ENDPOINT`
   and `AWS_IOT_ROLE_ALIAS=cp317-production` in the private production environment.
4. Preserve the existing database password and Django secret. Preserve the
   encryption key whenever encrypted user keys already exist. The managed source
   of truth is the `cp317/production/application` Secrets Manager JSON secret with
   `DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD` and `LOCAL_KEK_B64`. Retrieve values
   through the authorized operator session and inject private server files without
   displaying values or copying the operator's credentials to the server.
5. From the candidate release, pass both runtime paths for preflight and deploy:

   ```sh
   sudo env CP317_RELEASE=REVIEWED_SHORT_SHA \
     CP317_ENV_FILE=/etc/cp317/production.env \
     CP317_KEK_FILE=/etc/cp317/secrets/local_kek \
     CP317_AWS_IDENTITY_DIR=/etc/cp317/aws ./scripts/production.sh preflight
   ```

   Use the same flags with `deploy`, `restart-backend`, `backup`, `restore-check`
   and `status`. The updated installed `cp317` wrapper discovers these standard
   paths when they exist; release-directory commands still need explicit flags.
   Deploy only the reviewed commit, then update the active release pointer after
   health checks. Install its `infra/cp317` wrapper for later maintenance.
6. Verify actual credential issuance, permitted S3 operations, denied access
   outside `resources/`, and continued access after backend restart. Offline
   preflight validates configuration and the certificate/key pair, not cloud
   permissions. Unit coverage proves SDK refresh without waiting an hour;
   record live issuance/expiry separately.

The helper restricts the endpoint to the selected Region, uses verified mutual
TLS without redirects, bounds request time and response size, rejects malformed
or expired credentials, and returns sanitized failures. Both credential mounts
are read-only and exist only in the backend container. Static environment
credentials are cleared so they cannot shadow the renewable provider.

## Recovery and certificate replacement

Back up the stable encryption key independently of the database. A database dump
cannot decrypt stored user keys without its matching key. Secrets Manager is the
source of truth; the local runtime file is its protected delivery copy.

For host replacement, issue a new certificate using a new host-generated key and
CSR, restore the managed application secrets, and verify storage access before
retiring the old certificate. The identity stack retains replaced certificates,
policies and certificate attachments to avoid revoking a running release during
rotation. After verification, explicitly deactivate the old certificate, detach
its policy, and delete retired resources when no longer needed. Stack deletion
alone does not clean up retained identity material or the retained S3 bucket.

Record certificate expiry and schedule replacement before that date. Do not
rotate the application encryption key as part of certificate replacement; they
protect different data. Do not automatically revoke a certificate during an
ordinary application release.

References: [IoT credential provider](https://docs.aws.amazon.com/iot/latest/developerguide/authorizing-direct-aws.html),
[SDK process credentials](https://docs.aws.amazon.com/sdkref/latest/guide/feature-process-credentials.html),
[role trust restrictions](https://docs.aws.amazon.com/iot/latest/developerguide/cross-service-confused-deputy-prevention.html).
