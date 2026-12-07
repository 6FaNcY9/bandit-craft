# The gaming PCs the laptop administers (pc-admin.nix): tailnet address, Windows account, SSH host
# key. The lab's tunnels to them moved to the private bandit-cluster repo (master/pcs.nix there is a
# copy of this file: keep both equal).
{
  albert = {
    address = "100.98.68.118";
    user = "alber";
    hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINaR7hAH5s8eJlUaiDoSmqwkhNKvzyBMjVtgsgxx315v";
  };
  slayer = {
    address = "100.76.40.98";
    user = "yassi";
    hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIQqLzKYo4S6Ldqfyt9kWOUPNg82r8/QsJTKOPsqN1G9";
  };
}
